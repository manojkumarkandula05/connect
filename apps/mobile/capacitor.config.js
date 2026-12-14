// A test build pointed at an http development server must load the app from http://localhost,
// otherwise the WebView blocks its API calls as mixed content. Production builds use https.
const devServer = (process.env.VITE_API_URL ?? '').startsWith('http://');

/** @type {import('@capacitor/cli').CapacitorConfig} */
module.exports = {
  appId: 'org.connect.messenger',
  appName: 'CONNECT',
  webDir: '../web/dist-mobile',
  server: { androidScheme: devServer ? 'http' : 'https' },
  android: { allowMixedContent: false, captureInput: true },
  ios: { contentInset: 'always' },
};
