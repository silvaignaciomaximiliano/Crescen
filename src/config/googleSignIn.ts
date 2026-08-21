/**
 * Google Sign-In Client IDs from Google Cloud Console.
 *
 * These are NOT secrets — they're public identifiers embedded in client apps.
 * The security boundary is the SHA-1/bundle ID restriction on each client.
 *
 * To find/update:
 *   Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client IDs
 */

/** Web client — used as `webClientId` in GoogleSignin.configure() to get id_token */
export const GOOGLE_WEB_CLIENT_ID = '461548684483-ubblfbvgqt2rjrsls0vhh0r4gb5ho2im.apps.googleusercontent.com';

/** iOS client — used as `iosClientId` in GoogleSignin.configure() */
export const GOOGLE_IOS_CLIENT_ID = '461548684483-hjdvketnqhkammho7l7vt64k4j1b2cnh.apps.googleusercontent.com';

/**
 * iOS URL Scheme (reversed client ID).
 * Must match what's in app.json plugins → @react-native-google-signin/google-signin → iosUrlScheme
 * Format: com.googleusercontent.apps.{CLIENT_NUMBER}-{HASH}
 */
export const GOOGLE_IOS_URL_SCHEME = 'com.googleusercontent.apps.461548684483-hjdvketnqhkammho7l7vt64k4j1b2cnh';
