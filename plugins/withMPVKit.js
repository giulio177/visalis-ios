const { withXcodeProject } = require('@expo/config-plugins');

const REPO_URL = 'https://github.com/mpvkit/MPVKit.git';
const MIN_VERSION = '1.0.0';
const PRODUCT_NAME = 'MPVKit';

/**
 * Links the MPVKit Swift Package directly into the main iOS app target's Frameworks build phase.
 * Static pod targets (VisalisNative) compile against MPVKit via `spm_dependency`, but static
 * libraries do not embed transitive C binary targets (FFmpeg/libass/MoltenVK); linking MPVKit on
 * the app target lets Xcode link every transitive XCFramework and system library cleanly.
 */
module.exports = function withMPVKit(config) {
  return withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    const objects = project.hash.project.objects;

    objects.XCRemoteSwiftPackageReference = objects.XCRemoteSwiftPackageReference || {};
    objects.XCSwiftPackageProductDependency = objects.XCSwiftPackageProductDependency || {};

    // 1. Add XCRemoteSwiftPackageReference for MPVKit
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

    // Attach packageReferences to PBXProject root object
    const rootProjectUuid = project.getFirstProject().uuid;
    const rootProject = objects.PBXProject[rootProjectUuid];
    rootProject.packageReferences = rootProject.packageReferences || [];
    if (!rootProject.packageReferences.some((ref) => ref.value === pkgRefUuid)) {
      rootProject.packageReferences.push({
        value: pkgRefUuid,
        comment: `XCRemoteSwiftPackageReference "${PRODUCT_NAME}"`,
      });
    }

    // 2. Add XCSwiftPackageProductDependency for MPVKit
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

    // 3. Attach packageProductDependencies and PBXFrameworksBuildPhase entry to main app target
    const targetUuid = project.getFirstTarget().uuid;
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
