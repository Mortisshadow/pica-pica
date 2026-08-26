use crate::database::{ClipPlaylist, Database};
use crate::errors::{AppError, AppResult};
use crate::metadata::OnlineMetadataService;
use crate::player::ExternalPlayerService;
use crate::video::FfmpegTools;
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub struct AppState {
    pub database: Database,
    pub ffmpeg: FfmpegTools,
    pub online_metadata: OnlineMetadataService,
    pub external_player: ExternalPlayerService,
}

pub(crate) fn playable_clip_paths(playlist: ClipPlaylist) -> AppResult<(Vec<PathBuf>, usize)> {
    let selected_id = playlist
        .clips
        .get(playlist.selected_index)
        .map(|(id, _)| id.clone())
        .ok_or_else(|| {
            AppError::InvalidInput("The selected clip is not present in the playlist.".to_owned())
        })?;
    let mut paths = Vec::with_capacity(playlist.clips.len());
    let mut selected_index = None;

    for (clip_id, path) in playlist.clips {
        let valid_file = path.is_absolute()
            && std::fs::symlink_metadata(&path)
                .is_ok_and(|metadata| metadata.file_type().is_file());
        if !valid_file {
            if clip_id == selected_id {
                return Err(AppError::InvalidInput(
                    "The original clip is no longer available.".to_owned(),
                ));
            }
            continue;
        }
        let valid_playlist_path = path
            .to_str()
            .is_some_and(|value| !value.contains(['\r', '\n']));
        if !valid_playlist_path {
            if clip_id == selected_id {
                return Err(AppError::InvalidInput(
                    "The selected clip path cannot be added to a playlist.".to_owned(),
                ));
            }
            continue;
        }
        if clip_id == selected_id {
            selected_index = Some(paths.len());
        }
        paths.push(path);
    }

    let selected_index = selected_index.ok_or_else(|| {
        AppError::InvalidInput("The selected clip is not playable anymore.".to_owned())
    })?;
    Ok((paths, selected_index))
}

pub(crate) fn validate_clip_id(clip_id: &str) -> AppResult<()> {
    if clip_id.len() != 64 || !clip_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::InvalidInput("Invalid clip ID.".to_owned()));
    }
    Ok(())
}

pub(crate) fn validate_game_id(game_id: &str) -> AppResult<()> {
    if game_id.is_empty()
        || game_id.len() > 128
        || !game_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err(AppError::InvalidInput("Invalid game ID.".to_owned()));
    }
    Ok(())
}

pub(crate) fn safe_image_extension(path: &Path, bytes: &[u8]) -> AppResult<&'static str> {
    let extension = match path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("jpg" | "jpeg") if bytes.starts_with(&[0xff, 0xd8, 0xff]) => Some("jpg"),
        Some("png") if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => Some("png"),
        Some("webp") if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => {
            Some("webp")
        }
        _ => None,
    };
    extension.ok_or_else(|| {
        AppError::InvalidInput("Valid JPG, PNG, and WebP files are supported.".to_owned())
    })
}
