// AGP 9 ships Kotlin support built in; no separate Kotlin plugin.
plugins {
    id("com.android.application")
}

android {
    namespace = "com.clipsync"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.clipsync"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
    }

    buildTypes {
        release { isMinifyEnabled = false }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
}
