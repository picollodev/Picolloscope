import {InputFormat} from './input-format-spec'
import {COLOR_FAMILIES, ColorFamily, SHADES_PER_FAMILY} from './frame-palette'
import {ColorFamilyRule} from './url-params'
import {matchesPrefix, triangle} from './utils'


/*
## Frame colors

Frames use color families by managed namespace root or native module. `System` uses
purple; kernel/syscall frames and system libraries such as libc use black/charcoal;
other native modules and unknown symbols use gray. Both themes use theme-specific
shades. Dark-theme flamechart labels are always white.

Reserve a family with repeatable URL parameters, for example `colorFamily=Abc=gold`.
This can accompany `sourceLink=Abc=https://source.example/?q=%s` (URL-encode parameter
values when constructing a URL). Color prefixes use the same matching as source links:
exact match or prefix followed by a dot, trailing dots removed, first matching URL
rule wins. For native code, match the normalized module name: basename, lowercase,
without `.so` version suffixes or `.dll`/`.exe`/`.sys`/`.dylib` extensions.

Families: `gray`, `black`, `purple`, `gold`, `blue`, `teal`, `green`, `orange`, `red`,
`pink`, `brown`, `cyan`. Explicit rules may share a family. Automatic assignment
rotates through unreserved families, recycling only those; gray is the fallback
when none remain. Black, gray and purple are always reserved. Unknown symbols
remain gray. Colors are shared across threads and views of the same profile group.

*/

const SYSTEM_MODULES = new Set([
  'kernel', '[kernel]', '[kernel.kallsyms]', 'vmlinux', 'vmlinuz', '[vdso]', '[vsyscall]', 'linux-vdso',
  'libc', 'libpthread', 'librt', 'libdl', 'libm',
  'ntoskrnl', 'ntkrnlmp', 'hal', 'kernel32', 'kernelbase', 'ntdll', 'user32', 'win32k', 'win32kbase', 'win32kfull',
  'ucrtbase', 'msvcrt',
])

function moduleName(file: string): string {
  return file.replace(/\\/g, '/').split('/').pop()!.toLowerCase()
    .replace(/\.so(?:\.\d+)*$/, '').replace(/\.(dll|exe|sys|dylib)$/, '')
}

function identity(frame: InputFormat.FrameInfo, types: string[] | null | undefined) {
  const type = frame.type == null ? '' : types?.[frame.type] ?? ''
  const module = moduleName(frame.file ?? '')
  if (type === 'unknown' || module === '[unknown]' || /^(?:\[unknown\]|unknown(?:_|$)|0x[\da-f]+$)/i.test(frame.name)) {
    return {prefix: '', key: '', known: 'gray' as ColorFamily}
  }
  const method = frame.methodMetadata
  if (method) {
    const namespace = method.declaringType.namespace
    const prefix = namespace ? `${namespace}.${method.declaringType.name}` : method.declaringType.name
    return {prefix, key: `managed:${namespace.split('.')[0] || method.declaringType.name}`, known: matchesPrefix(prefix, 'System') ? 'purple' as ColorFamily : undefined}
  }
  if (type === 'managed' || (!type && !module && frame.name.includes('.'))) {
    const prefix = frame.name.slice(frame.name.lastIndexOf('!') + 1)
    return {prefix, key: `managed:${prefix.split('.')[0]}`, known: matchesPrefix(prefix, 'System') ? 'purple' as ColorFamily : undefined}
  }
  const system = type === 'kernel' || type === 'syscall' || SYSTEM_MODULES.has(module) || /^libc(?:[-.]|$)/.test(module) ||
    /^(?:__x64_sys_|__arm64_sys_|__ia32_sys_|__do_sys_|__se_sys_|sys_|SyS_|entry_SYSCALL|do_syscall_|\[syscall\])/.test(frame.name)
  return {prefix: module, key: `native:${module || frame.name}`, known: (system ? 'black' : 'gray') as ColorFamily}
}

const originalFrameCounts = new WeakMap<InputFormat.Metadata, number>()

export function preserveFrameColorAssignments(metadata: InputFormat.Metadata): void {
  if (!originalFrameCounts.has(metadata)) originalFrameCounts.set(metadata, metadata.frames.length)
}

export function getFrameColorBuckets(metadata: InputFormat.Metadata, rules: readonly ColorFamilyRule[]): Map<number | string, number> {
  const originalCount = originalFrameCounts.get(metadata) ?? metadata.frames.length
  const reserved = new Set<ColorFamily>(['gray', 'black', 'purple', ...rules.map(rule => rule.family)])
  const available = COLOR_FAMILIES.filter(family => !reserved.has(family))
  const frames = metadata.frames.map((frame, index) => {
    const id = identity(frame, metadata.frameTypes)
    const family = id.key === '' ? 'gray' : rules.find(rule => matchesPrefix(id.prefix, rule.namespacePrefix))?.family ?? id.known
    return {frame, index, id, family}
  })
  const originalKeys = [...new Set(frames.filter(entry => entry.index < originalCount && !entry.family).map(entry => entry.id.key))].sort()
  const addedKeys = [...new Set(frames.filter(entry => entry.index >= originalCount && !entry.family).map(entry => entry.id.key))].sort()
  const keys = [...new Set([...originalKeys, ...addedKeys])]
  const automatic = new Map(keys.map((key, index) => [key, available[index % available.length] ?? 'gray']))
  // Keep the existing file/name ordering and triangular shade variation, across shared metadata
  // rather than per-thread subsets so colors agree in all views and derived profiles.
  frames.sort((a, b) => {
    const addedOrder = Number(a.index >= originalCount) - Number(b.index >= originalCount)
    if (addedOrder) return addedOrder
    const x = (a.frame.file || '') + a.frame.name
    const y = (b.frame.file || '') + b.frame.name
    return x < y ? -1 : x > y ? 1 : 0
  })
  const buckets = new Map<number | string, number>()
  frames.forEach((entry, index) => {
    const family = entry.family ?? automatic.get(entry.id.key)!
    const shadeCount = originalCount || frames.length
    const oldBucket = Math.floor(255 * (index % shadeCount) / shadeCount)
    const shade = Math.round(-triangle(30 * oldBucket / 255) * (SHADES_PER_FAMILY - 1))
    buckets.set(entry.index, COLOR_FAMILIES.indexOf(family) * SHADES_PER_FAMILY + shade)
  })
  return buckets
}
