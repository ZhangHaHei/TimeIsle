fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        cc::Build::new()
            .file("src/group.m")
            .flag("-fobjc-arc")
            .compile("timeisle_group");
    }
    tauri_build::build()
}
