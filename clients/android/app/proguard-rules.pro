# Keep Kotlinx Serialization generated serializers
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class dev.onair.data.**$$serializer { *; }
-keepclassmembers class dev.onair.data.** {
    *** Companion;
}
-keepclasseswithmembers class dev.onair.data.** {
    kotlinx.serialization.KSerializer serializer(...);
}
