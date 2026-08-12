//! Framework-independent JSON-lines bridge for the Linux Electron host.

use crate::database::Database;
use crate::errors::{AppError, AppResult};
use crate::library::execute_scan;
use crate::metadata::{OnlineMetadataService, ProviderKey};
use crate::models::{
    ApiKeyUpdate, BootstrapState, ClipCursor, CustomArtworkUpdate, MetadataSelection,
    MetadataUpdate,
};
use crate::player::{ExternalPlayerKind, ExternalPlayerService};
use crate::runtime::{
    AppState, playable_clip_paths, safe_image_extension, validate_clip_id, validate_game_id,
};
use crate::video::FfmpegTools;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{self, BufRead, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};

const WORKER_COUNT: usize = 4;
const QUEUE_CAPACITY: usize = 16;

#[derive(Debug, Deserialize)]
struct Request {
    id: Value,
    method: String,
    #[serde(default, alias = "params")]
    args: Value,
}

#[derive(Debug, Serialize)]
struct Response {
    id: Value,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<ErrorBody>,
}

#[derive(Debug, Serialize)]
struct ErrorBody {
    code: &'static str,
    message: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GameClipsArgs {
    game_id: String,
    cursor: Option<ClipCursor>,
    limit: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExternalPlaylistArgs {
    game_id: String,
    clip_id: String,
    player: ExternalPlayerKind,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StopPlayerArgs {
    session_id: u64,
}

#[derive(Deserialize)]
struct ConfigureArgs {
    #[serde(rename = "rootPath")]
    root_path: String,
}

#[derive(Deserialize)]
struct UpdateMetadataArgs {
    update: MetadataUpdate,
}

#[derive(Deserialize)]
struct ProviderKeyArgs {
    update: ApiKeyUpdate,
}

#[derive(Deserialize)]
struct SearchMetadataArgs {
    query: String,
}

#[derive(Deserialize)]
struct ApplyMetadataArgs {
    selection: MetadataSelection,
}

#[derive(Deserialize)]
struct CustomArtworkArgs {
    update: CustomArtworkUpdate,
}

pub fn run(app_data: &Path, resource_dir: Option<&Path>) -> io::Result<()> {
    let database = Database::open(app_data).map_err(app_start_error)?;
    let online_metadata =
        OnlineMetadataService::new(database.cache_path()).map_err(app_start_error)?;
    let state = Arc::new(AppState {
        external_player: ExternalPlayerService::new(database.cache_path()),
        ffmpeg: FfmpegTools::detect(resource_dir),
        database,
        online_metadata,
    });
    let output = Arc::new(Mutex::new(BufWriter::new(io::stdout())));
    let scan_lock = Arc::new(Mutex::new(()));
    let (sender, receiver) = mpsc::sync_channel::<Request>(QUEUE_CAPACITY);
    let receiver = Arc::new(Mutex::new(receiver));
    let mut workers = Vec::with_capacity(WORKER_COUNT);

    for index in 0..WORKER_COUNT {
        let state = Arc::clone(&state);
        let output = Arc::clone(&output);
        let receiver = Arc::clone(&receiver);
        let scan_lock = Arc::clone(&scan_lock);
        workers.push(
            std::thread::Builder::new()
                .name(format!("pica-sidecar-{index}"))
                .spawn(move || worker_loop(&state, &receiver, &output, &scan_lock))?,
        );
    }

    for line in io::stdin().lock().lines() {
        let line = line?;
        match serde_json::from_str::<Request>(&line) {
            Ok(request) => {
                if sender.send(request).is_err() {
                    break;
                }
            }
            Err(error) => write_response(
                &output,
                Response::failure(
                    Value::Null,
                    "malformed_request",
                    format!("Malformed request: {error}"),
                ),
            )?,
        }
    }
    drop(sender);
    for worker in workers {
        worker
            .join()
            .map_err(|_| io::Error::other("A sidecar worker stopped unexpectedly."))??;
    }
    Ok(())
}

fn worker_loop(
    state: &AppState,
    receiver: &Mutex<mpsc::Receiver<Request>>,
    output: &Mutex<BufWriter<io::Stdout>>,
    scan_lock: &Mutex<()>,
) -> io::Result<()> {
    loop {
        let request = receiver
            .lock()
            .map_err(|_| io::Error::other("The request queue is unavailable."))?
            .recv();
        let Ok(request) = request else {
            return Ok(());
        };
        let id = request.id;
        let result = if matches!(request.method.as_str(), "configure_library" | "scan_library") {
            let _guard = scan_lock
                .lock()
                .map_err(|_| io::Error::other("The scan coordinator is unavailable."))?;
            dispatch(state, &request.method, request.args)
        } else {
            dispatch(state, &request.method, request.args)
        };
        let response = match result {
            Ok(result) => Response::success(id, result),
            Err(error) => Response::app_error(id, error),
        };
        write_response(output, response)?;
    }
}

fn write_response(output: &Mutex<BufWriter<io::Stdout>>, response: Response) -> io::Result<()> {
    let mut output = output
        .lock()
        .map_err(|_| io::Error::other("The response stream is unavailable."))?;
    serde_json::to_writer(&mut *output, &response).map_err(io::Error::other)?;
    output.write_all(b"\n")?;
    output.flush()
}

impl Response {
    fn success(id: Value, result: Value) -> Self {
        Self {
            id,
            ok: true,
            result: Some(result),
            error: None,
        }
    }

    fn failure(id: Value, code: &'static str, message: String) -> Self {
        Self {
            id,
            ok: false,
            result: None,
            error: Some(ErrorBody { code, message }),
        }
    }

    fn app_error(id: Value, error: AppError) -> Self {
        let code = match &error {
            AppError::NotConfigured => "not_configured",
            AppError::InvalidRoot(_) | AppError::InvalidInput(_) => "invalid_input",
            AppError::Io(_) => "filesystem_error",
            AppError::Database(_) => "database_error",
            AppError::Task(_) => "task_error",
            AppError::Network(_) => "network_error",
            AppError::SecretStore(_) => "credential_store_error",
        };
        Self::failure(id, code, error.to_string())
    }
}

fn dispatch(state: &AppState, method: &str, args: Value) -> AppResult<Value> {
    match method {
        "get_bootstrap" => serialize(bootstrap(state)?),
        "get_library" => serialize(
            state
                .database
                .load_library(state.ffmpeg.available, &state.ffmpeg.source)?,
        ),
        "get_game_clips" => {
            let args: GameClipsArgs = deserialize(args)?;
            if args.game_id.len() > 128 || !(1..=100).contains(&args.limit) {
                return Err(AppError::InvalidInput(
                    "Invalid clip page request.".to_owned(),
                ));
            }
            serialize(
                state
                    .database
                    .load_clip_page(&args.game_id, args.cursor.as_ref(), args.limit)?,
            )
        }
        "configure_library" => {
            let args: ConfigureArgs = deserialize(args)?;
            serialize(execute_scan(
                &state.database,
                Path::new(&args.root_path),
                &state.ffmpeg,
            )?)
        }
        "scan_library" => {
            let root = state.database.root_path()?.ok_or(AppError::NotConfigured)?;
            serialize(execute_scan(&state.database, &root, &state.ffmpeg)?)
        }
        "get_external_player_availability" => serialize(state.external_player.availability()),
        "open_external_playlist" => {
            let args: ExternalPlaylistArgs = deserialize(args)?;
            validate_game_id(&args.game_id)?;
            validate_clip_id(&args.clip_id)?;
            let playlist = state.database.clip_playlist(&args.game_id, &args.clip_id)?;
            let (paths, selected_index) = playable_clip_paths(playlist)?;
            serialize(
                state
                    .external_player
                    .launch(args.player, paths, selected_index)?,
            )
        }
        "stop_external_player" => {
            let args: StopPlayerArgs = deserialize(args)?;
            state.external_player.stop(args.session_id)?;
            Ok(Value::Null)
        }
        "update_game_metadata" => {
            let args: UpdateMetadataArgs = deserialize(args)?;
            state.database.update_metadata(&args.update)?;
            serialize(
                state
                    .database
                    .load_library(state.ffmpeg.available, &state.ffmpeg.source)?,
            )
        }
        "get_provider_settings" => serialize(state.online_metadata.settings()),
        "save_provider_api_key" => {
            let args: ProviderKeyArgs = deserialize(args)?;
            serialize(state.online_metadata.save_key(
                ProviderKey::parse(&args.update.provider)?,
                &args.update.api_key,
            )?)
        }
        "search_game_metadata" => {
            let args: SearchMetadataArgs = deserialize(args)?;
            serialize(state.online_metadata.search_rawg(&args.query)?)
        }
        "apply_game_metadata" => {
            let args: ApplyMetadataArgs = deserialize(args)?;
            let update = state
                .online_metadata
                .resolve_rawg(&args.selection.game_id, &args.selection.rawg_id)?;
            state.database.apply_provider_metadata(&update)?;
            serialize(
                state
                    .database
                    .load_library(state.ffmpeg.available, &state.ffmpeg.source)?,
            )
        }
        "set_custom_artwork" => {
            let args: CustomArtworkArgs = deserialize(args)?;
            set_custom_artwork(state, args.update)?;
            serialize(
                state
                    .database
                    .load_library(state.ffmpeg.available, &state.ffmpeg.source)?,
            )
        }
        _ => Err(AppError::InvalidInput(
            "Unsupported sidecar method.".to_owned(),
        )),
    }
}

fn bootstrap(state: &AppState) -> AppResult<BootstrapState> {
    let root_path = state.database.root_path()?;
    let media_compatibility_scan_required =
        root_path.is_some() && state.database.media_compatibility_scan_required()?;
    let library = if root_path.is_some() {
        Some(
            state
                .database
                .load_library(state.ffmpeg.available, &state.ffmpeg.source)?,
        )
    } else {
        None
    };
    Ok(BootstrapState {
        configured: root_path.is_some(),
        root_path: root_path.map(|path| path.to_string_lossy().into_owned()),
        cache_path: state.database.cache_path().to_string_lossy().into_owned(),
        ffmpeg_available: state.ffmpeg.available,
        ffmpeg_source: state.ffmpeg.source.clone(),
        media_compatibility_scan_required,
        library,
    })
}

fn set_custom_artwork(state: &AppState, update: CustomArtworkUpdate) -> AppResult<()> {
    if !matches!(update.kind.as_str(), "poster" | "hero") {
        return Err(AppError::InvalidInput("Unknown artwork type.".to_owned()));
    }
    validate_game_id(&update.game_id)?;
    let source = PathBuf::from(&update.source_path)
        .canonicalize()
        .map_err(|_| AppError::InvalidInput("The image file was not found.".to_owned()))?;
    if !source.is_file() {
        return Err(AppError::InvalidInput(
            "The selected artwork is not a file.".to_owned(),
        ));
    }
    if source.metadata()?.len() > 25 * 1024 * 1024 {
        return Err(AppError::InvalidInput(
            "Artwork must not exceed 25 MB.".to_owned(),
        ));
    }
    let bytes = std::fs::read(&source)?;
    let extension = safe_image_extension(&source, &bytes)?;
    let hash = blake3::hash(&bytes).to_hex();
    let directory = state
        .database
        .cache_path()
        .join("artwork")
        .join("manual");
    std::fs::create_dir_all(&directory)?;
    let destination = directory.join(format!(
        "{}-{}-{}.{}",
        update.game_id,
        update.kind,
        &hash[..12],
        extension
    ));
    if !destination.exists() {
        std::fs::write(&destination, bytes)?;
    }
    state
        .database
        .set_custom_artwork(&update.game_id, &update.kind, &destination)
}

fn deserialize<T: for<'de> Deserialize<'de>>(value: Value) -> AppResult<T> {
    serde_json::from_value(value)
        .map_err(|error| AppError::InvalidInput(format!("Invalid request arguments: {error}")))
}

fn serialize<T: Serialize>(value: T) -> AppResult<Value> {
    serde_json::to_value(value)
        .map_err(|error| AppError::Task(format!("Could not serialize response: {error}")))
}

fn app_start_error(error: AppError) -> io::Error {
    io::Error::other(error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn request_accepts_args_and_legacy_params() {
        let current: Request = serde_json::from_value(json!({
            "id": "one",
            "method": "get_library",
            "args": null
        }))
        .expect("current request");
        let legacy: Request = serde_json::from_value(json!({
            "id": "two",
            "method": "get_library",
            "params": null
        }))
        .expect("legacy request");
        assert_eq!(current.id, json!("one"));
        assert_eq!(legacy.id, json!("two"));
    }

    #[test]
    fn clip_page_arguments_use_the_frontend_shape() {
        let args: GameClipsArgs = deserialize(json!({
            "gameId": "example",
            "cursor": null,
            "limit": 48
        }))
        .expect("clip page arguments");
        assert_eq!(args.game_id, "example");
        assert_eq!(args.limit, 48);
    }
}
