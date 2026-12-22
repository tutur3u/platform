plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Distribution identity (see distribution/README.md). The production ID is only
// produced by the production flavor; development and staging carry suffixes.
val easyBaseApplicationId = "com.tuturuuu.partner.easylearningcenter"

// Release signing comes only from the protected CI environment. There is no
// local properties-file fallback and no debug-key fallback: a release task without a
// complete, readable upload keystore fails before anything is packaged.
val easySigningEnv = listOf(
    "EASY_ANDROID_KEYSTORE_PATH",
    "EASY_ANDROID_KEYSTORE_PASSWORD",
    "EASY_ANDROID_KEY_ALIAS",
    "EASY_ANDROID_KEY_PASSWORD",
).associateWith { System.getenv(it)?.takeIf { value -> value.isNotBlank() } }
val easyKeystoreFile = easySigningEnv["EASY_ANDROID_KEYSTORE_PATH"]?.let { file(it) }
val easyReleaseSigningReady =
    easySigningEnv.values.all { it != null } && easyKeystoreFile?.isFile == true

android {
    namespace = easyBaseApplicationId
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = easyBaseApplicationId
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (easyReleaseSigningReady) {
            create("easyRelease") {
                storeFile = easyKeystoreFile
                storePassword = easySigningEnv["EASY_ANDROID_KEYSTORE_PASSWORD"]
                keyAlias = easySigningEnv["EASY_ANDROID_KEY_ALIAS"]
                keyPassword = easySigningEnv["EASY_ANDROID_KEY_PASSWORD"]
            }
        }
    }

    flavorDimensions += "environment"
    productFlavors {
        create("development") {
            dimension = "environment"
            applicationIdSuffix = ".dev"
            manifestPlaceholders["appName"] = "[DEV] EASY Learning Center"
        }
        create("staging") {
            dimension = "environment"
            applicationIdSuffix = ".stg"
            manifestPlaceholders["appName"] = "[STG] EASY Learning Center"
        }
        create("production") {
            dimension = "environment"
            manifestPlaceholders["appName"] = "EASY Learning Center"
        }
    }

    buildTypes {
        getByName("release") {
            // Never the debug key. Without the protected keystore this stays
            // unset and the task-graph guard below stops the build.
            signingConfig = if (easyReleaseSigningReady) {
                signingConfigs.getByName("easyRelease")
            } else {
                null
            }
        }
    }
}

// Fail closed: any release packaging, bundling or signing task needs the
// protected upload keystore. Debug and profile builds are unaffected.
gradle.taskGraph.whenReady {
    val releaseTasks = allTasks.filter { task ->
        task.project == project &&
            Regex("^(package|bundle|sign|assemble)\\w*Release(Bundle)?$").matches(task.name)
    }
    if (releaseTasks.isNotEmpty() && !easyReleaseSigningReady) {
        val missing = easySigningEnv.filterValues { it == null }.keys.toMutableList()
        if (easyKeystoreFile?.isFile == false) {
            missing += "EASY_ANDROID_KEYSTORE_PATH (file not found)"
        }
        throw GradleException(
            "EASY release signing is not configured (${missing.joinToString()}). " +
                "Release builds are only signed in the protected CI environment; " +
                "use a debug or profile build locally."
        )
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
