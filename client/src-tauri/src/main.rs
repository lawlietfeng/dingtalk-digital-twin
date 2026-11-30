// Windows 发布版不显示额外的控制台窗口。
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

fn main() {
  app_lib::run();
}
