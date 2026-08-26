use std::path::PathBuf;

fn main() {
    let mut args = std::env::args_os().skip(1);
    let mut app_data = None;
    let mut resource = None;
    while let Some(flag) = args.next() {
        match flag.to_string_lossy().as_ref() {
            "--app-data" => app_data = args.next().map(PathBuf::from),
            "--resources" => resource = args.next().map(PathBuf::from),
            _ => {
                eprintln!("unknown argument");
                std::process::exit(2)
            }
        }
    }
    let app_data = app_data.unwrap_or_else(|| {
        eprintln!("missing app-data path");
        std::process::exit(2)
    });
    if let Err(error) = pica_pica_lib::sidecar::run(&app_data, resource.as_deref()) {
        eprintln!("sidecar failed: {error}");
        std::process::exit(1)
    }
}
