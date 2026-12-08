const fs = require('node:fs');
const path = require('node:path');
const { withXcodeProject } = require('@expo/config-plugins');

const REPO_URL = 'https://github.com/mpvkit/MPVKit.git';
const MIN_VERSION = '1.0.0';
const PRODUCT_NAME = 'MPVKit';
const MPV_SOURCE_FILES = ['VisalisMetalLayer.swift', 'MPVPlayerBackend.swift'];

/**
 * Links the MPVKit Swift Package directly (and ONLY once) into the main Visalis iOS app target
 * and compiles the MPV backend Swift files directly inside the app target.
 * Keeping MPVKit off the static VisalisNative pod prevents duplicate symbol errors from
 * static library merging while giving the app full access to all transitive FFmpeg/MoltenVK/libass libraries.
 */
module.exports = function withMPVKit(config) {
  return withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    const objects = project.hash.project.objects;
    const projectRoot = mod.modRequest.projectRoot;
    const platformRoot = mod.modRequest.platformProjectRoot;
    const projectName = mod.modRequest.projectName || 'Visalis';

    // 1. Copy MPV Swift files into ios/<projectName>/ and add them to the main target's Sources build phase.
    const srcDir = path.join(projectRoot, 'modules', 'visalis-native', 'mpv-sources');
    const dstDir = path.join(platformRoot, projectName);
    fs.mkdirSync(dstDir, { recursive: true });

    const targetUuid = project.getFirstTarget().uuid;
    const mainGroupKey = project.findPBXGroupKey({ name: projectName });

    for (const fileName of MPV_SOURCE_FILES) {
      const srcPath = path.join(srcDir, fileName);
      const dstPath = path.join(dstDir, fileName);
      fs.copyFileSync(srcPath, dstPath);

      const relPath = `${projectName}/${fileName}`;
      if (!project.hasFile(relPath)) {
        project.addSourceFile(relPath, { target: targetUuid }, mainGroupKey);
      }
    }

    // 2. Add XCRemoteSwiftPackageReference for MPVKit
    objects.XCRemoteSwiftPackageReference = objects.XCRemoteSwiftPackageReference || {};
    objects.XCSwiftPackageProductDependency = objects.XCSwiftPackageProductDependency || {};

    let pkgRefUuid = Object.keys(objects.XCRemoteSwiftPackageReference).find(
      (k) => !k.endsWith('_comment') && objects.XCRemoteSwiftPackageReference[k].repositoryURL === `"${REPO_URL}"`,
    );

    if (!pkgRefUuid) {
      pkgRefUuid = project.generateUuid();
      objects.XCRemoteSwiftPackageReference[pkgRefUuid] = {
        isa: 'XCRemoteSwiftPackageReference',
        repositoryURL: `"${REPO_URL}"`,
        requirement: {
          kind: 'upToNextMajorVersion',
          minimumVersion: `"${MIN_VERSION}"`,
        },
      };
      objects.XCRemoteSwiftPackageReference[`${pkgRefUuid}_comment`] = `XCRemoteSwiftPackageReference "${PRODUCT_NAME}"`;
    }

    const rootProjectUuid = project.getFirstProject().uuid;
    const rootProject = objects.PBXProject[rootProjectUuid];
    rootProject.packageReferences = rootProject.packageReferences || [];
    if (!rootProject.packageReferences.some((ref) => ref.value === pkgRefUuid)) {
      rootProject.packageReferences.push({
        value: pkgRefUuid,
        comment: `XCRemoteSwiftPackageReference "${PRODUCT_NAME}"`,
      });
    }

    // 3. Add XCSwiftPackageProductDependency for MPVKit
    let productDepUuid = Object.keys(objects.XCSwiftPackageProductDependency).find(
      (k) => !k.endsWith('_comment') && objects.XCSwiftPackageProductDependency[k].productName === PRODUCT_NAME,
    );

    if (!productDepUuid) {
      productDepUuid = project.generateUuid();
      objects.XCSwiftPackageProductDependency[productDepUuid] = {
        isa: 'XCSwiftPackageProductDependency',
        package: pkgRefUuid,
        package_comment: `XCRemoteSwiftPackageReference "${PRODUCT_NAME}"`,
        productName: PRODUCT_NAME,
      };
      objects.XCSwiftPackageProductDependency[`${productDepUuid}_comment`] = PRODUCT_NAME;
    }

    // 4. Attach packageProductDependencies and PBXFrameworksBuildPhase entry to main app target
    const nativeTarget = objects.PBXNativeTarget[targetUuid];
    nativeTarget.packageProductDependencies = nativeTarget.packageProductDependencies || [];
    if (!nativeTarget.packageProductDependencies.some((dep) => dep.value === productDepUuid)) {
      nativeTarget.packageProductDependencies.push({
        value: productDepUuid,
        comment: PRODUCT_NAME,
      });
    }

    const buildFileUuid = project.generateUuid();
    objects.PBXBuildFile[buildFileUuid] = {
      isa: 'PBXBuildFile',
      productRef: productDepUuid,
      productRef_comment: PRODUCT_NAME,
    };
    objects.PBXBuildFile[`${buildFileUuid}_comment`] = `${PRODUCT_NAME} in Frameworks`;

    const frameworksPhaseRef = (nativeTarget.buildPhases || []).find(
      (phase) => objects.PBXFrameworksBuildPhase && objects.PBXFrameworksBuildPhase[phase.value],
    );
    if (frameworksPhaseRef) {
      const frameworksPhase = objects.PBXFrameworksBuildPhase[frameworksPhaseRef.value];
      frameworksPhase.files = frameworksPhase.files || [];
      const alreadyLinked = frameworksPhase.files.some((f) => f.comment === `${PRODUCT_NAME} in Frameworks`);
      if (!alreadyLinked) {
        frameworksPhase.files.push({
          value: buildFileUuid,
          comment: `${PRODUCT_NAME} in Frameworks`,
        });
      }
    }

    return mod;
  });
};
