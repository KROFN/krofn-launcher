declare global {
  interface Window {
    krofn: import("../preload/index").KrofnPreloadBridge;
  }
}

export {};
