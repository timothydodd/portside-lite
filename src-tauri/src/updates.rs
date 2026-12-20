//! In-app updates from Drydock (https://registry.dodd.rocks), only in builds made with the
//! `drydock-updates` cargo feature. Only the macOS build published to Drydock turns it on, together
//! with `tauri.drydock.conf.json` (endpoint + public key); every other build gets a plugin that does
//! nothing and no "Check for Updates…" item.
//!
//! Shortly after launch, and every 12 hours while running, ask Drydock for a newer release. When
//! there is one, ask the user; on yes download, verify (the updater checks the signature), install
//! and relaunch. "Later" isn't asked again for the same version until the next launch.
//!
//! "Check for Updates…" (app menu under About, and the tray menu) checks right away and always
//! says how it went: the install prompt, "… is the latest version.", or why it couldn't check.

use tauri::menu::MenuItem;
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime};

/// Menu id of "Check for Updates…"; the plugin handles its clicks from any menu.
#[cfg_attr(not(feature = "drydock-updates"), allow(dead_code))]
const MENU_ID: &str = "drydock-check-updates";

/// "Check for Updates…" for the tray menu; `None` in builds without the updater.
pub fn menu_item<R: Runtime, M: Manager<R>>(app: &M) -> tauri::Result<Option<MenuItem<R>>> {
    #[cfg(feature = "drydock-updates")]
    return MenuItem::with_id(app, MENU_ID, "Check for Updates…", true, None::<&str>).map(Some);
    #[cfg(not(feature = "drydock-updates"))]
    {
        let _ = app;
        Ok(None)
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = Builder::new("drydock-updates");
    #[cfg(feature = "drydock-updates")]
    let builder = builder.on_event(|app, event| match event {
        // After setup: registering the updater plugin from a plugin's own setup would deadlock.
        tauri::RunEvent::Ready => {
            imp::add_to_app_menu(app);
            let app = app.clone();
            std::thread::spawn(move || imp::run(app));
        }
        tauri::RunEvent::MenuEvent(e) if e.id() == MENU_ID => imp::check_now(app),
        _ => {}
    });
    builder.build()
}

#[cfg(feature = "drydock-updates")]
mod imp {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use std::time::Duration;

    use tauri::{AppHandle, Runtime};
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    use tauri_plugin_updater::UpdaterExt;

    const FIRST_CHECK: Duration = Duration::from_secs(5);
    const RECHECK: Duration = Duration::from_secs(12 * 60 * 60);
    const MAX_NOTES: usize = 800;

    /// The updater plugin is registered (`app.updater()` panics before that).
    static READY: AtomicBool = AtomicBool::new(false);
    /// A check, or its prompt, is under way; a second one waits its turn by not starting.
    static BUSY: AtomicBool = AtomicBool::new(false);
    /// "Check for Updates…" was clicked: the check under way (or the next one) reports its result.
    static MANUAL: AtomicBool = AtomicBool::new(false);
    /// Version the user said "Later" to; the automatic check doesn't ask about it again.
    static DECLINED: Mutex<Option<String>> = Mutex::new(None);

    /// macOS: "Check for Updates…" right under "About" in the app menu.
    pub fn add_to_app_menu<R: Runtime>(app: &AppHandle<R>) {
        #[cfg(target_os = "macos")]
        {
            use tauri::menu::{MenuItem, MenuItemKind};
            let Some(menu) = app.menu() else { return };
            let Some(MenuItemKind::Submenu(app_menu)) = menu.items().ok().and_then(|items| items.into_iter().next()) else {
                return;
            };
            match MenuItem::with_id(app, super::MENU_ID, "Check for Updates…", true, None::<&str>) {
                Ok(item) => {
                    let _ = app_menu.insert(&item, 1);
                }
                Err(e) => eprintln!("updates: could not add the menu item: {e}"),
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = app;
    }

    pub fn run<R: Runtime>(app: AppHandle<R>) {
        if let Err(e) = app.plugin(tauri_plugin_updater::Builder::new().build()) {
            eprintln!("updates: could not start the updater: {e}");
            return;
        }
        READY.store(true, Ordering::SeqCst);
        std::thread::sleep(FIRST_CHECK);
        loop {
            check(&app);
            std::thread::sleep(RECHECK);
        }
    }

    /// "Check for Updates…": check now, off the main thread, and report the result.
    pub fn check_now<R: Runtime>(app: &AppHandle<R>) {
        MANUAL.store(true, Ordering::SeqCst);
        let app = app.clone();
        std::thread::spawn(move || check(&app));
    }

    fn check<R: Runtime>(app: &AppHandle<R>) {
        // A check already under way reports to a manual click itself (MANUAL is set).
        if BUSY.swap(true, Ordering::SeqCst) {
            return;
        }
        check_once(app);
        BUSY.store(false, Ordering::SeqCst);
    }

    fn tell<R: Runtime>(app: &AppHandle<R>, text: String, kind: MessageDialogKind) {
        app.dialog().message(text).title("Software Update").kind(kind).blocking_show();
    }

    fn check_once<R: Runtime>(app: &AppHandle<R>) {
        let name = app.package_info().name.clone();
        let result = if READY.load(Ordering::SeqCst) {
            app.updater().and_then(|u| tauri::async_runtime::block_on(u.check())).map_err(|e| e.to_string())
        } else {
            Err("the updater hasn't started yet; try again in a moment".to_string())
        };
        let manual = MANUAL.swap(false, Ordering::SeqCst);
        let update = match result {
            Ok(Some(update)) => update,
            Ok(None) => {
                if manual {
                    let current = app.package_info().version.to_string();
                    tell(app, format!("{name} {current} is the latest version."), MessageDialogKind::Info);
                }
                return;
            }
            // Off the home network Drydock can't be reached: that is normal, so the automatic
            // check only logs it.
            Err(e) => {
                eprintln!("updates: check failed: {e}");
                if manual {
                    tell(app, format!("Couldn't check for updates:\n{e}"), MessageDialogKind::Error);
                }
                return;
            }
        };
        let mut declined = DECLINED.lock().unwrap_or_else(|e| e.into_inner());
        if !manual && declined.as_deref() == Some(update.version.as_str()) {
            return;
        }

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
        drop(declined);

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
