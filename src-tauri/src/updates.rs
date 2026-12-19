//! In-app updates from Drydock (https://registry.dodd.rocks), only in builds made with the
//! `drydock-updates` cargo feature. Only the macOS build published to Drydock turns it on, together
//! with `tauri.drydock.conf.json` (endpoint + public key); every other build gets a plugin that does
//! nothing.
//!
//! Shortly after launch, and every 12 hours while running, ask Drydock for a newer release. When
//! there is one, ask the user; on yes download, verify (the updater checks the signature), install
//! and relaunch. "Later" isn't asked again for the same version until the next launch.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::Runtime;

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = Builder::new("drydock-updates");
    #[cfg(feature = "drydock-updates")]
    let builder = builder.on_event(|app, event| {
        // After setup: registering the updater plugin from a plugin's own setup would deadlock.
        if let tauri::RunEvent::Ready = event {
            let app = app.clone();
            std::thread::spawn(move || imp::run(app));
        }
    });
    builder.build()
}

#[cfg(feature = "drydock-updates")]
mod imp {
    use std::time::Duration;

    use tauri::{AppHandle, Runtime};
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    use tauri_plugin_updater::UpdaterExt;

    const FIRST_CHECK: Duration = Duration::from_secs(5);
    const RECHECK: Duration = Duration::from_secs(12 * 60 * 60);
    const MAX_NOTES: usize = 800;

    pub fn run<R: Runtime>(app: AppHandle<R>) {
        if let Err(e) = app.plugin(tauri_plugin_updater::Builder::new().build()) {
            eprintln!("updates: could not start the updater: {e}");
            return;
        }
        std::thread::sleep(FIRST_CHECK);
        let mut declined: Option<String> = None;
        loop {
            check(&app, &mut declined);
            std::thread::sleep(RECHECK);
        }
    }

    fn check<R: Runtime>(app: &AppHandle<R>, declined: &mut Option<String>) {
        // Off the home network Drydock can't be reached: that is normal, so only log it.
        let update = match app.updater().map(|u| tauri::async_runtime::block_on(u.check())) {
            Ok(Ok(Some(update))) => update,
            Ok(Ok(None)) => return,
            Ok(Err(e)) | Err(e) => {
                eprintln!("updates: check failed: {e}");
                return;
            }
        };
        if declined.as_deref() == Some(update.version.as_str()) {
            return;
        }

        let name = app.package_info().name.clone();
        let mut notes = update.body.clone().unwrap_or_default().trim().to_string();
        if notes.chars().count() > MAX_NOTES {
            notes = notes.chars().take(MAX_NOTES).collect::<String>() + "…";
        }
        let mut message = format!(
            "{name} {} is available. You have {}.",
            update.version, update.current_version
        );
        if !notes.is_empty() {
            message.push_str("\n\n");
            message.push_str(&notes);
        }
        message.push_str(&format!("\n\nInstall it now? {name} restarts when it's done."));

        let install = app
            .dialog()
            .message(message)
            .title("Update available")
            .kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Install and Restart".into(),
                "Later".into(),
            ))
            .blocking_show();
        if !install {
            *declined = Some(update.version.clone());
            return;
        }

        match tauri::async_runtime::block_on(update.download_and_install(|_, _| {}, || {})) {
            Ok(()) => app.restart(),
            Err(e) => {
                app.dialog()
                    .message(format!("The update could not be installed: {e}"))
                    .title("Update failed")
                    .kind(MessageDialogKind::Error)
                    .blocking_show();
            }
        }
    }
}
