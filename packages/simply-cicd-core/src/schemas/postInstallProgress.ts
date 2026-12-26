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

import { z } from 'zod';

/** What `POST_INSTALL_PROGRESS.json` holds between attempts at an `install-packaged` stage. */
export const postInstallProgressSchema = z
  .object({
    /** The `04t` whose post-install script hasn't succeeded yet, by deployment name (`local` for the project's own). */
    unfinished: z.record(z.string(), z.string()),
  })
  .strict();

export type PostInstallProgress = z.infer<typeof postInstallProgressSchema>;
