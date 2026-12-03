/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this
 * software and associated documentation files (the "Software"), to deal in the Software
 * without restriction, including without limitation the rights to use, copy, modify,
 * merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
 * permit persons to whom the Software is furnished to do so.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
 * PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
 * HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
 * OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
 * SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

import { awscdk, github, javascript } from "projen";
import { ReleaseTrigger } from "projen/lib/release";

import { TypeScriptProject } from "projen/lib/typescript";
// @ts-ignore
import { PnpmWorkspace, workspacePackages } from "./projenrc/pnpm";
// @ts-ignore
import { Nx } from "./projenrc/nx";
// @ts-ignore
import { EslintFlatConfig } from "./projenrc/eslint";
import { NodeProject, TypeScriptModuleResolution } from "projen/lib/javascript";
// @ts-ignore
import { overrideFormatting, zipLambdaFunction, zipRuntime } from "./projenrc/utils";
import { TaskStep } from "projen/lib/task-model";


const defaultReleaseBranch = "main";
// Pinned so that projen synthesis is reproducible. Previously this was read
// from `npm show aws-cdk-lib version` at synth time, so every projen run moved
// the ranges to the latest release. Dependabot or a maintainer bumps these
// here (and re-runs projen) when upgrading CDK.
// - cdkVersion: minimum aws-cdk-lib version (rendered as ^cdkVersion).
// - cdkCliVersion: the aws-cdk CLI, versioned separately (2.1000+) since 2025.
const cdkVersion = "2.275.0";
const cdkCliVersion = "2.1147.0";
// @types/node tracks the Lambda runtime (Runtime.NODEJS_LATEST = nodejs24.x),
// independently of minNodeVersion, which projen would otherwise use.
const typesNodeVersion = "^24";
// projen itself. ^ on a 0.x version only allows patch updates (0.104.x), so
// Dependabot's lockfile-only updates stay on this minor line. Bump it here and
// re-run projen to move to a newer minor.
const projenVersion = "^0.104.25";
// PR title lint action for .github/workflows/pull-request-lint.yml, pinned by
// commit SHA. projen 0.104.x still pins v6.1.1, so this overrides its pin.
// Remove the override once projen pins this version (or newer) itself.
const semanticPrAction = "amannn/action-semantic-pull-request@66e72920af32222769c386d81f89656ebcb6d6d5"; // v6.1.4
// Minimum Node.js for contributors and tooling (rendered as engines.node).
// @npmcli/arborist 10 requires ^22.22.2 || ^24.15.0 || >=26; Node 20 is EOL.
const nodeVersion = "24.15.0";
const pnpmVersion = "8.15.3";
const jsiiReleaseVersion = "1.94.0";
// Actions for .github/workflows/pull-request-build.yml, pinned by commit SHA.
const checkoutAction = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1"; // v7.0.1
const setupNodeAction = "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce"; // v7.2.0
// CI runs on the current Node LTS. Lambdas stay on nodejs24.x and engines.node
// stays at nodeVersion below; this is only the runner's Node.
const ciNodeVersion = "26";
const namespace = "@saml-authn-and-authz-example-for-aws-transfer-family";

// Security overrides for transitive dependencies, rendered into the root
// package.json under `pnpm.overrides`. Keys use pnpm's `name@<selector>` form,
// which projen's addPackageResolutions() cannot express, so they are written
// with package.addField() instead. Edit this list, not package.json.
const pnpmOverrides: Record<string, string> = {
  "form-data@<2.5.6": ">=2.5.6",
  "form-data@>=4.0.0 <4.0.6": ">=4.0.6",
  "fast-xml-parser@<4.5.5": ">=4.5.5",
  "braces@<3.0.3": ">=3.0.3",
  "brace-expansion@<1.1.16": ">=1.1.16",
  "brace-expansion@>=2.0.0 <2.1.6": ">=2.1.6",
  "brace-expansion@>=4.0.0 <5.0.12": ">=5.0.12 <6.0.0",
  "follow-redirects@<1.16.2": ">=1.16.2 <2.0.0",
  "nanoid@<3.3.12": ">=3.3.12",
  "postcss@<8.5.18": ">=8.5.18",
  "rollup@>=4.0.0 <4.59.0": ">=4.59.0",
  "glob@>=10.2.0 <10.5.0": ">=10.5.0",
  // GHSA-qxr8-q827-836c (glob >=13.0.5 <=14.0.5); cacache 21 declares ^14.0.3.
  "glob@>=13.0.5 <14.0.7": ">=14.0.7 <15.0.0",
  // GHSA-ghv9-86vm-4v8m (cross-spawn >=7.0.0 <7.1.0), via eslint.
  "cross-spawn@>=7.0.0 <7.1.2": ">=7.1.2 <8.0.0",
  // Every tar 7.x is vulnerable (GHSA-25mm-r35j-6hgm and the advisories of
  // 2026-12-02); the fixes are only in 8.x. pacote 22 (^7.4.3) and node-gyp 13
  // (^7.5.7), both pulled in by @npmcli/arborist, have no release on tar 8.
  "tar@<8.0.5": ">=8.0.5 <9.0.0",
  "sigstore@<4.1.1": ">=4.1.1",
  "ip-address@<10.3.1": ">=10.3.1",
  "js-yaml@>=3.0.0 <3.15.2": ">=3.15.2",
  "js-yaml@>=4.0.0 <4.3.2": ">=4.3.2",
  "tmp@<0.2.6": ">=0.2.6",
  "flatted@<3.4.2": ">=3.4.2",
  "aws-cdk-lib@<2.260.0": ">=2.260.0",
  "constructs@<10.5.0": ">=10.5.0",
  "minimatch@>=3.0.0 <3.1.3": ">=3.1.3 <4.0.0",
  "minimatch@>=5.0.0 <5.1.8": ">=5.1.8 <6.0.0",
  // 11.0.8+ fixes GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4 and GHSA-hqmv-qgp3-jx75.
  "minimatch@>=7.0.0 <11.0.10": ">=11.0.10 <12.0.0",
  "vite@>=5.0.0 <6.4.5": ">=6.4.5 <7.0.0",
  "tinypool@<2.1.2": ">=2.1.2 <3.0.0",
  "esbuild@<0.25.0": ">=0.25.0 <0.26.0",
  "ejs@<3.1.10": ">=3.1.10",
  "picomatch@>=2.0.0 <2.3.2": ">=2.3.2 <3.0.0",
  "uuid@<11.1.1": ">=11.1.1 <12.0.0",
  "postcss-selector-parser@<7.1.6": ">=7.1.6 <8.0.0",
  "@smithy/config-resolver@<4.4.0": ">=4.4.0 <5.0.0",
  "axios@>=1.0.0 <1.20.0": ">=1.20.0 <2.0.0",
  "smol-toml@<1.7.1": ">=1.7.1 <2.0.0",
  "diff@>=4.0.0 <4.0.4": ">=4.0.4 <5.0.0",
  // cacache 21.0.2 moves to glob ^14.0.3, dropping glob 13 (GHSA-3g3m-2fjr-6pw4).
  "cacache@>=21.0.0 <21.0.2": ">=21.0.2 <22.0.0"
};

const main = async () => {
  const root = new TypeScriptProject({
    name: `${namespace}/root`,
    defaultReleaseBranch,
    packageManager: javascript.NodePackageManager.PNPM,
    projenCommand: "pnpm dlx projen",
    projenVersion,
    pnpmVersion,
    // Filled in by PnpmWorkspace once the subprojects exist.
    pnpmOptions: { workspaceYamlOptions: { packages: workspacePackages } },
    minNodeVersion: nodeVersion,
    projenrcTs: true,
    sampleCode: false,
    license: "MIT-0",
    copyrightOwner: "Amazon.com, Inc. or its affiliates. All Rights Reserved.",
    // Fixed so LICENSE does not change to the current year on every projen run.
    copyrightPeriod: "2024",
    tsconfig: {
      compilerOptions: {
        target: "ES2022",
        lib: ["ES2022"]
      },
      include: ["projen/**/*.ts"]
    },
    gitignore: [".DS_Store", ".idea", "*.iml", ".$*", "appsec"],
    // Jest and eslint are disabled at the root as they will be
    // configured by each subproject. Using a single jest/eslint
    // config at the root is out of scope for this walkthrough
    eslint: false,
    jest: false,

    // Disable default github actions workflows generated
    // by projen as we will generate our own later (that uses nx)
    depsUpgradeOptions: { workflow: false },
    buildWorkflow: false,
    release: false,
    devDeps: [
      // ^10.0.5 depends on pacote ^22, which fixes GHSA-w4pp-8pjf-rmxw
      // (pacote <21.5.1). Used by projenrc/utils.ts to build zip-runtime.
      "@npmcli/arborist@^10.0.5",
      "@types/npm-packlist",
      "@types/npmcli__arborist",
      "prettier@^3.9.10"
    ]
  });

  const infrastructure = new awscdk.AwsCdkTypeScriptApp({
    name: `infrastructure`,
    packageName: `${namespace}/infrastructure`,
    jsiiReleaseVersion,
    outdir: "./packages/infrastructure",
    parent: root,
    cdkVersion,
    cdkCliVersion: `^${cdkCliVersion}`,
    defaultReleaseBranch,

    packageManager: root.package.packageManager,
    projenCommand: root.projenCommand,
    projenVersion,
    pnpmVersion,
    minNodeVersion: root.minNodeVersion,
    projenrcTs: true,
    sampleCode: false,
    licensed: false,
    jest: false,
    github: false,
    eslint: true,
    requireApproval: awscdk.ApprovalLevel.NEVER,
    appEntrypoint: "main.ts",
    tsconfig: {
      compilerOptions: {
        target: "ESNext",
        // projen 0.104's awscdk defaults switched to module NodeNext and
        // turned these checks off; keep the values this project used before.
        module: "CommonJS",
        noUnusedLocals: true,
        noUnusedParameters: true,
        noFallthroughCasesInSwitch: true,
        strictPropertyInitialization: true,
        esModuleInterop: true,
        allowSyntheticDefaultImports: true,
        moduleResolution: TypeScriptModuleResolution.BUNDLER,
        strict: true,
        noEmit: true,
        isolatedModules: true
      }

    },

    eslintOptions: {

      dirs: ["src/runtime"],
      devdirs: ["test"],
      ignorePatterns: ["test/*"]
    },
    releaseTrigger: ReleaseTrigger.manual({}),
    majorVersion: 0,
    deps: [
      "@middy/core@4.7.0",
      // Verifies Cognito access tokens in the auth path; see
      // test/runtime/handlers/JwtVerification.test.ts before changing.
      "aws-jwt-verify@^5.2.1",
      "@aws-crypto/sha256-js",
      "@aws-lambda-powertools/logger",
      "@aws-lambda-powertools/metrics",
      "@aws-lambda-powertools/tracer",
      "@aws-sdk/client-cognito-identity-provider@^3.1161.0",
      "@aws-sdk/client-dynamodb@^3.1161.0",
      "@aws-sdk/client-ssm@^3.1161.0",
      "@aws-sdk/client-secrets-manager@^3.1161.0",
      "@aws-sdk/util-dynamodb",
      "@aws-sdk/types@^3.975.0",
      "@smithy/node-http-handler@^4.14.1",
      "@smithy/protocol-http",
      "@smithy/signature-v4@^5.7.5",
      "@smithy/types",
      "aws-xray-sdk",
      "@types/aws-lambda@^8.10.164"
    ] /* Runtime dependencies of this module. */,
    // description: undefined,  /* The description is just a string that helps people understand the purpose of the package. */
    devDeps: [

      `aws-cdk-lib@^${cdkVersion}`,
      "cdk-assets@^4.8.0",
      "cdk-nag",
      "sinon@^22.1.0",
      "@types/sinon@^22.0.2",
      "vitest"
    ]
  });

  // projen's awscdk and eslint components add these without a version after
  // the constructor's devDeps are processed, so set them here.
  infrastructure.addDevDeps("esbuild@^0.28.2", "eslint-plugin-import@^2.32.0");

  // projen adds @types/node@^<minNodeVersion major>; follow the Lambda runtime instead.
  root.addDevDeps(`@types/node@${typesNodeVersion}`);
  infrastructure.addDevDeps(`@types/node@${typesNodeVersion}`);

  // nx local cache
  root.gitignore.exclude(".nx/");

  root.github?.tryFindWorkflow("pull-request-lint")?.file?.addOverride("jobs.validate.steps.0.uses", semanticPrAction);
  // GitHub blocks pull_request_target by default in public repos since 2026-12-02
  // (startup_failure). The lint only reads the PR title, so pull_request works.
  const lintFile = root.github?.tryFindWorkflow("pull-request-lint")?.file;
  lintFile?.addDeletionOverride("on.pull_request_target");
  lintFile?.addOverride("on.pull_request", {
    types: ["labeled", "opened", "synchronize", "reopened", "ready_for_review", "edited"],
  });

  // Build and test every pull request. No secrets and no AWS credentials: the
  // synth step uses a fake account and fixed AZ context so cdk-nag runs offline.
  // pull_request (not pull_request_target) because this job runs PR code.
  const buildWorkflow = new github.GithubWorkflow(root.github!, "pull-request-build", {
    limitConcurrency: true,
    concurrencyOptions: { group: "${{ github.workflow }}-${{ github.ref }}", cancelInProgress: true }
  });
  buildWorkflow.on({ pullRequest: {}, workflowDispatch: {} });
  buildWorkflow.addJob("build", {
    name: "Build and test",
    runsOn: ["ubuntu-latest"],
    timeoutMinutes: 30,
    permissions: { contents: github.workflows.JobPermission.READ },
    steps: [
      { name: "Checkout", uses: checkoutAction, with: { "persist-credentials": false } },
      { name: "Set up Node.js", uses: setupNodeAction, with: { "node-version": ciNodeVersion } },
      { name: "Install pnpm", run: `npm install --global pnpm@${pnpmVersion}` },
      { name: "Install dependencies", run: "pnpm install --frozen-lockfile" },
      // Compiles, lints and synthesizes (with cdk-nag). Not `projen build`: the
      // root tsc --build fails with TS18003 (no inputs) on main.
      { name: "Build", run: "npx projen nx" },
      { name: "Unit tests", run: "pnpm --dir packages/infrastructure exec vitest run" },
      {
        name: "Synth with cdk-nag",
        run: "pnpm --dir packages/infrastructure exec cdk synth --quiet --no-version-reporting --output \"$RUNNER_TEMP/cdk.out\"",
        env: {
          CDK_DEFAULT_ACCOUNT: "123456789012",
          CDK_DEFAULT_REGION: "us-east-1",
          CDK_CONTEXT_JSON: '{"availability-zones:account=123456789012:region=us-east-1":["us-east-1a","us-east-1b","us-east-1c"]}'
        }
      },
      {
        name: "Check for uncommitted changes",
        run: "git diff --exit-code"
      }
    ]
  });
  buildWorkflow.file?.addOverride("permissions", { contents: "read" });

  new PnpmWorkspace(root);
  new Nx(root); // add nx to root
  root.package.addField("pnpm", { overrides: pnpmOverrides });
  root.npmrc.addConfig("auto-install-peers", "true");
  root.tasks.addTask("nx", {
    receiveArgs: true
  });
  root.tasks.addTask("deploy", {
    receiveArgs: true
  });
  root.tasks.addTask("destroy", {
    receiveArgs: true
  });
  root.tasks.addTask("prettier", {
    receiveArgs: true
  });
  // ESLint 9 flat config (eslint.config.mjs) instead of .eslintrc.json. Must run
  // before overrideFormatting, which adds the prettier step to the eslint task.
  new EslintFlatConfig(infrastructure);
  overrideFormatting(infrastructure);

  [infrastructure].forEach(value => {


    root.tasks.tryFind("nx")?.exec(`nx build ${value.package.packageName}`, {
      receiveArgs: true
    });
    root.tasks.tryFind("prettier")?.exec(`nx prettier ${value.package.packageName}`, {
      receiveArgs: true
    });
    root.tasks.tryFind("deploy")?.exec(`nx deploy ${value.package.packageName}`, {
      receiveArgs: true
    });
    root.tasks.tryFind("destroy")?.exec(`nx destroy ${value.package.packageName}`, {
      receiveArgs: true
    });
  });

  await zipRuntime(infrastructure, [
    "@aws-verified-permissions-example",
    "@aws-lambda-powertools",
    "@aws-sdk",
    "@smithy",
    "@types",
    "constructs"], (p: NodeProject, esBuildExternal: string) => {
    const steps: TaskStep[] = [
      {
        exec: "rm -Rf ./lib/runtime"
      },
      {
        exec: "mkdir ./dist"
      },
      ...zipLambdaFunction("src/runtime/handlers/ATFServerIdentityProvider.ts", esBuildExternal),
      ...zipLambdaFunction("src/runtime/handlers/SamlCallbackHandler.ts", esBuildExternal),
      ...zipLambdaFunction("src/runtime/handlers/CognitoServiceProviderMetaDataHandler.ts", esBuildExternal),
      ...zipLambdaFunction("src/runtime/handlers/IdentityProviderRouter.ts", esBuildExternal),
      {
        exec: `out="$(pwd)/dist/lambdas-layer.zip" && cd /tmp/${p.name} && zip -r "$out" ./nodejs`
      }
    ];
    return steps;
  });
  root.synth();
};

main().then(() => {

}).catch(reason => {
  throw new Error(reason);
});