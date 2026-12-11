# Shipping Stub as an iPhone app

The iPhone app wraps the existing React client with Capacitor. It talks to the
deployed server, so the server changes on this branch must be live first.

## 1. Server (Railway)

1. Fix the production build (it has been failing since June 2026) and deploy this branch.
2. Set `STORAGE_DRIVER=s3` and the `S3_*` variables. Local files are wiped on each deploy.
3. Set `APPLE_BUNDLE_ID` (same as `appId` in `client/capacitor.config.ts`).
4. Set `ADMIN_USER_IDS` to your own user id so you can work the report queue.
5. Run the new migration (`npx prisma migrate deploy` runs on start).

## 2. Apple Developer account (you, once)

1. Enroll in the Apple Developer Program ($99 a year).
2. Certificates, Identifiers & Profiles > Identifiers: add an App ID with the
   bundle ID above and turn on **Sign in with Apple**.
3. App Store Connect: create the app record with the same bundle ID.

## 3. Build on a Mac (Xcode 26 or later)

```bash
npm install
cp client/.env.ios.example client/.env.ios   # then fill in the values
npm run build:ios -w client                  # first run: see the next line
cd client && npx cap add ios && npx cap sync ios && npx cap open ios
```

In Xcode:

1. Signing & Capabilities: pick your team, add **Sign in with Apple**.
2. Info > URL Types: add a URL scheme `stubapp` (must match `IOS_URL_SCHEME`).
3. Info.plist: add
   - `NSCameraUsageDescription`: "Stub uses the camera to photograph your tickets."
   - `NSPhotoLibraryUsageDescription`: "Stub checks where and when your photos were
     taken to find games and concerts you went to, and lets you add photos of your
     tickets and events. Your photos stay on your phone."
   - `PHPhotoLibraryPreventAutomaticLimitedAccessAlert` = YES (the Import page has
     its own "Choose more photos" button, so iOS shouldn't also prompt on launch).
   - `ITSAppUsesNonExemptEncryption` = NO (the app only uses standard HTTPS).
4. Assets > AppIcon: add the 1024 x 1024 icon.
5. Run on a phone and check: sign up, Google sign-in returns to the app,
   Sign in with Apple, add a stub, report and block, delete account.
6. Product > Archive, then Distribute App > App Store Connect > Upload.

### Photo scan (native plugin)

The Import page's "Scan My Photo Library" uses a small plugin in this repo,
`client/native/photo-locations` (Swift). It's an npm dependency of the client, so
`npx cap sync ios` adds it to the Xcode project automatically; there's nothing
to copy by hand. It reads only each photo's location and capture time
(`PHAsset`), never image data, and the app sends the server only the points
taken at a known venue.

To check it on a phone: take or keep a photo with location on at a stadium or
venue in `server/src/data/venues.json` (or AirDrop one in), tap **Scan My Photo
Library**, try both **Allow Full Access** and **Limit Access**, and confirm the
game or show is found. Then turn access off in Settings and check the message.

## 4. App Store Connect

Fill in the listing, privacy answers and review notes from the release
checklist, attach the build, add a demo account for the reviewer, and submit.

## What the iPhone app leaves out in v1

- Stub+ upgrade is hidden (`isNativeApp` in Settings). Payments are still a
  placeholder on the server, and selling it in the app would need Apple's
  in-app purchase.
