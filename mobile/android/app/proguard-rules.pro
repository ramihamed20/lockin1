# Keep Capacitor plugins and Lock-in custom native plugins for reflection
-keep class ly.lockin.app.plugins.** { *; }
-keep class com.getcapacitor.** { *; }
-keepattributes *Annotation*
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
# AndroidX Credentials & Google ID
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
