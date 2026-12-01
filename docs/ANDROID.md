# Android owner app

## PWA (recommended, free, no build)
Open the dashboard URL in Chrome on Android > menu > **Install app** / **Add to Home screen**. Updates arrive when you redeploy. Client data is never cached offline.

## Capacitor APK (optional)
Needs Android Studio. Set `apiUrl` in site.config.json to your Worker address, add `https://localhost` to ALLOWED_ORIGINS in wrangler.toml, and deploy. In the commands below, `npm run build` writes the app files to apps/dashboard/dist. Then:

    npm run build
    cd apps/android
    npm init -y
    npm install @capacitor/core @capacitor/cli @capacitor/android
    npx cap add android
    npx cap sync
    npx cap open android

Build > Build APK, and install it on your own phone. File downloads may not work inside the wrapper; use the browser for ZIPs and invoices.
