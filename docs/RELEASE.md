# MOTF Mobile release workflow

> **Do not submit yet.** The app is still a mock-engine scaffold. TestFlight/Play builds should wait until the on-device engine and model pack are real and validated.
>
> Current account state: Apple Developer Program is **not paid**, so TestFlight is unavailable. Google Play Console is **not paid**, so Android beta testing will use a signed APK hosted on the landing page until that changes. No store submission should be attempted until the real engine is complete.

## Prerequisites

### Accounts
- **Expo/EAS account** — currently not logged in on this machine.
- **Apple Developer Program** — required for TestFlight. TestFlight cannot be used with a free Apple account.
- **App Store Connect** app for bundle id `com.motf.mobile`.
- **Google Play Console** app for package `com.motf.mobile` — requires the one-time registration fee.
- Google Play service account JSON for automated EAS submission, or submit the AAB manually from the Play Console.

### Local tooling
- Xcode 26.2 is installed.
- Only an `Apple Development` certificate is present locally. EAS can create managed App Store distribution credentials once an Apple Developer Program account is connected.
- Run `npm run typecheck` before every release build.

### Product readiness
- Replace the mock engine with the native on-device engine.
- Select, convert, license, and verify the production model pack.
- Finalize MOTF icon, splash, screenshots, privacy policy, and terms.
- Confirm model license permits distribution in TestFlight/Play builds.

## One-time setup

```bash
cd mobile/app
npx eas-cli login
```

Add `expo.account` to `app.json` if EAS asks for an explicit account slug.

## iOS TestFlight

```bash
cd mobile/app
npm run typecheck
npx eas-cli build -p ios --profile production
npx eas-cli submit -p ios --profile production
```

Choose an existing App Store Connect app or let EAS create one. Internal testers can be added without App Store review; external testers require review.

## Android Play internal testing

```bash
cd mobile/app
npm run typecheck
npx eas-cli build -p android --profile production
npx eas-cli submit -p android --profile production
```

`eas.json` sets the Android submission track to `internal`. Add tester emails in the Play Console to share the install link.

## Android direct APK fallback

If the Play Console fee is not paid yet, build a signed APK and host it on the landing page:

```bash
cd mobile/app
npx eas-cli build -p android --profile preview
```

Download the resulting APK from EAS, place it at `landing-page/public/downloads/Motf-mobile.apk`, and link to `/downloads/Motf-mobile.apk`. Testers must allow installation from unknown sources.

## Important

TestFlight is the practical iOS beta distribution method; iPhone sideloading from a website is not a viable user-friendly option.
