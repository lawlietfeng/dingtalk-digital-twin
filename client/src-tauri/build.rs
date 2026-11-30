fn main() {
    let target = std::env::var("TARGET").expect("Cargo 未设置 TARGET");
    println!("cargo:rustc-env=TAURI_BUILD_TARGET={target}");
    tauri_build::build()
}
