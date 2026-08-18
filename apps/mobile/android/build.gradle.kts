allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

val newBuildDir: Directory =
    rootProject.layout.buildDirectory
        .dir("../../build")
        .get()
rootProject.layout.buildDirectory.value(newBuildDir)

subprojects {
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)
}

/**
 * Raise every plugin's compileSdk to match the app's.
 *
 * The `onnxruntime` plugin declares compileSdk 33 but pulls in
 * androidx.exifinterface:1.4.1, which refuses to be compiled against anything below 34.
 * That is a gap in the plugin, not in this project, and it fails the build outright.
 *
 * Reached reflectively rather than through AGP's typed extension: the root build script
 * has no AGP on its classpath, so `com.android.build.gradle.BaseExtension` will not
 * resolve here.
 *
 * Registered BEFORE the `evaluationDependsOn(":app")` block below. That call forces
 * evaluation, and `afterEvaluate` on an already-evaluated project is a hard error — so
 * ordering here is load-bearing, not cosmetic. The `state.executed` branch covers
 * projects Gradle has already finished with by the time this runs.
 *
 * Only compileSdk moves. minSdk and targetSdk are untouched, so nothing about device
 * support or runtime behaviour changes.
 */
fun Project.raiseCompileSdk() {
    val android = extensions.findByName("android") ?: return
    runCatching {
        val current = android.javaClass
            .getMethod("getCompileSdkVersion")
            .invoke(android) as? String
        val currentApi = current?.removePrefix("android-")?.toIntOrNull() ?: 0
        if (currentApi in 1..35) {
            android.javaClass
                .getMethod("compileSdkVersion", Int::class.javaPrimitiveType)
                .invoke(android, 36)
            logger.lifecycle("compileSdk $currentApi -> 36 for ${project.name}")
        }
    }
}

subprojects {
    if (state.executed) raiseCompileSdk() else afterEvaluate { raiseCompileSdk() }
}

subprojects {
    project.evaluationDependsOn(":app")
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
