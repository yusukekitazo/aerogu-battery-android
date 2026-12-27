plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing is supplied only through environment variables (GitHub Secrets
// in CI). No keystore or password is ever committed to this repository.
//   ANDROID_KEYSTORE_PATH      path to the decoded .jks/.keystore file
//   ANDROID_KEYSTORE_PASSWORD  keystore password
//   ANDROID_KEY_ALIAS          key alias
//   ANDROID_KEY_PASSWORD       key password
val keystorePath: String? = System.getenv("ANDROID_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }
val hasReleaseSigning = keystorePath != null &&
    !System.getenv("ANDROID_KEYSTORE_PASSWORD").isNullOrBlank() &&
    !System.getenv("ANDROID_KEY_ALIAS").isNullOrBlank() &&
    !System.getenv("ANDROID_KEY_PASSWORD").isNullOrBlank()

android {
    namespace = "jp.aerogu.battery"
    compileSdk = 35
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "jp.aerogu.battery"
        // Android 12+ only: BLUETOOTH_CONNECT is the single runtime permission.
        // No BLUETOOTH_SCAN and no location permission are used.
        minSdk = 31
        targetSdk = 35
        versionCode = 3
        versionName = "0.3.0"
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(keystorePath!!)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            // Without the Secrets above this produces an unsigned APK, which
            // Android will not install. The CI workflow fails loudly in that
            // case instead of silently shipping a differently-signed APK
            // (a changed signing key would break in-place updates).
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

// Built by studio/ (see .github/workflows/build.yml), not kept in the repository.
val pages = listOf("studio/index.html", "apply/apply.js").map { file("src/main/assets/$it") }
tasks.named("preBuild") {
    doFirst {
        pages.forEach { check(it.exists()) { "$it is missing: run studio/dya/build.sh and npm run build in studio/" } }
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
