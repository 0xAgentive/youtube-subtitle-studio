import type { BrowserWindow, IpcMainInvokeEvent, Session } from 'electron';

export const RESTRICTIVE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://i.ytimg.com https://*.ggpht.com",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

export const SECURE_WEB_PREFERENCES = {
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  contextIsolation: true,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  plugins: false,
  experimentalFeatures: false,
};

export function applySecurityRestrictions(win: BrowserWindow): void {
  const contents = win.webContents;

  // 1. Block unexpected navigation inside the window
  contents.on('will-navigate', (event, navigationUrl) => {
    const parsed = new URL(navigationUrl);
    // Only permit local file or app protocol navigation
    if (parsed.protocol !== 'file:' && parsed.protocol !== 'app:') {
      event.preventDefault();
      console.warn(`Blocked navigation to: ${navigationUrl}`);
    }
  });

  // 2. Deny opening new windows
  contents.setWindowOpenHandler(({ url }) => {
    console.warn(`Blocked window.open for: ${url}`);
    return { action: 'deny' };
  });

  // 3. Deny all browser permissions (camera, microphone, geolocation, etc.)
  contents.session.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(false);
  });
}

export function setupSecurityHeaders(session: Session): void {
  session.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [RESTRICTIVE_CSP],
        'X-Content-Type-Options': ['nosniff'],
        'X-Frame-Options': ['DENY'],
      },
    });
  });
}

export function validateIpcSender(event: IpcMainInvokeEvent): boolean {
  if (!event.senderFrame) return false;
  const origin = event.senderFrame.url;
  // Must originate from file:// or app://
  return origin.startsWith('file:') || origin.startsWith('app:') || origin.startsWith('http://localhost');
}
