/*
Standalone profile-loading debugger; no test framework.

In VSCode, open the speedscope folder and add this configuration to
.vscode/launch.json (inside "configurations"):

{
  "type": "node",
  "request": "launch",
  "name": "Debug profile merge",
  "runtimeArgs": ["--import", "tsx"],
  "program": "${workspaceFolder}/src/debug-merge.ts",
  "cwd": "${workspaceFolder}",
  "console": "integratedTerminal",
  "skipFiles": ["<node_internals>/**"]
}

Run that configuration with F5. At the first debugger statement, inspect
currentProfile and baseProfile. Calltree merging is currently unavailable.

The paths below use /mnt/c/temp/DIff. Change profileIndex to select a different
thread; current.profiles contains the available profiles.
For artificial matching cases, use sample/profiles/matching/current.pcl and
sample/profiles/matching/base.pcl instead. expected.json describes the results.
*/

import {File} from 'node:buffer'
import {readFileSync} from 'node:fs'
import {importProfilesFromFile} from './lib/import'

const currentPath = '/mnt/c/temp/DIff/current.pcl'
const basePath = '/mnt/c/temp/DIff/base.pcl'
const profileIndex = 0

async function main() {
  const current = await importProfilesFromFile(
    new File([readFileSync(currentPath)], 'current.pcl') as unknown as globalThis.File,
  )
  const base = await importProfilesFromFile(
    new File([readFileSync(basePath)], 'base.pcl') as unknown as globalThis.File,
  )
  if (!current || !base) throw new Error('Both files must contain profiles')

  const currentProfile = current.profiles[profileIndex]
  const baseProfile = base.profiles[profileIndex]
  if (!currentProfile || !baseProfile) {
    throw new Error(`Both files must contain a profile at index ${profileIndex}`)
  }

  debugger
  // Disabled until calltree comparison is reimplemented. Retained as the debugger entry point for a future merge.
  // const merged = Profile.mergeProfiles(currentProfile, baseProfile)
  // debugger
  // console.log(`Merged ${currentProfile.displayName}: ${merged.groupedCalltreeRoot.children.length} root children`)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
