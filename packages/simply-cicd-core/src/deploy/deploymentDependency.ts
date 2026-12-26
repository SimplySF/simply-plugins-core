/*
 * Copyright (c) 2026, SimplySF.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Whether an `sfdx-project.json` dependency is the package `deploymentName` deploys: its `package` is
 * the name itself, or a version alias of it (`name@1.2.3-4`, and a 2GP branch version's
 * `name@1.2.3-4-branch`). The same `name@` prefix `cloneRepo` resolves a ref from.
 */
export function isDeploymentDependency(dependencyPackage: string | undefined, deploymentName: string): boolean {
  return dependencyPackage === deploymentName || Boolean(dependencyPackage?.startsWith(`${deploymentName}@`));
}
