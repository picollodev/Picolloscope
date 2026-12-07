# Picolloscope URL parameters

Append parameters to the viewer URL as `?key=value&key=value`. Names and enum values are case-sensitive. Encode each value with `URLSearchParams` (especially nested URLs, `&`, `#`, and `%s`). Parameters are read from the query string, not the fragment. Unknown parameters are ignored. Repeated scalar parameters use the first value. `ignoreNamespace`, `ignoreSubtree`, `sourceLink`, and `colorFamily` accept multiple rules.

## Parameters

| Parameter | Behavior |
| --- | --- |
| `profileURL` | Loads the current profile from a URL; relative URLs are supported. The resource must be accessible to the browser, including any required CORS permission. |
| `baseProfileURL` | Loads a comparison base alongside `profileURL`. Currently used only with `embedded` present. Threads are paired by unique matching profile names; weight units must agree. |
| `title` | Overrides the overall title and browser-tab title. With `baseTitle` and an active comparison, becomes the current-side display title instead; see below. |
| `baseTitle` | Base-side display title when both titles are nonempty, different, and comparison is displayed. Does not load a base profile itself. |
| `embedded` | Presence flag: disables local file opening/drop and D/Shift+D shortcuts; hides Open, Diff-file, and theme controls. Info and the header comparison swap button remain available. Defaults to system theme unless `theme` is supplied. |
| `view` | Initial view: `left-heavy` (Flamegraph), `sandwich`, `call-tree`, or `time-ordered`. Timeline is currently disabled, so `time-ordered` does not activate it. Default is Flamegraph. |
| `theme` | `light`, `dark`, or `system`. Overrides the saved theme on startup. Invalid values are ignored. |
| `trimUnknownRoots` | Presence flag. For sampled stacks beginning with an unknown frame, removes the prefix before the first managed frame. Requires unknown/managed frame-type metadata; leaves stacks without a managed frame unchanged. |
| `trimUnknownLeafs` | Presence flag. For sampled stacks ending with an unknown frame, removes the suffix after the last managed frame. Same metadata requirements as root trimming. Spelling is `Leafs`. |
| `ignoreNamespace` | Repeatable namespace prefix. A sampled stack whose leaf matches after trimming contributes zero weight to the grouped call tree. Applies to both URL-loaded comparison inputs. |
| `ignoreSubtree` | Repeatable case-sensitive managed method name such as `Bench.Timing.OnStart`, without a parameter list. Drops the entire sample when the method appears anywhere on the trimmed stack. Applies to both comparison inputs. |
| `sourceLink` | Repeatable `prefix=URL-template` rule. Template must contain `%s`, replaced with the URL-encoded method search name from structured method metadata. Without that metadata no source link is generated. Built-in fallback: `System=https://source.dot.net/#q=%s`. |
| `colorFamily` | Repeatable `prefix=family` rule reserving a color family. Families: `gray`, `black`, `purple`, `gold`, `blue`, `teal`, `green`, `orange`, `red`, `pink`, `brown`, `cyan`. |
| `localProfilePath` | Parsed but currently unused; does not load a local file. |

Presence flags are enabled even with `=false` or `=0`; omit the parameter to disable them. Trimming applies to both URL-loaded comparison inputs.

## Comparison titles and direction

- With both `title` and `baseTitle` nonempty and different: `Current title ⇄ Base title`, without brackets or an additional global title. Equal titles are treated as if `baseTitle` were absent, using the bracketed fallback below.
- Otherwise the existing heading is followed by `[current label ⇄ base label]`. Labels use distinct embedded profile names; otherwise distinct filenames with `.pcl` removed (case-insensitive); otherwise the literal words `current` and `base`. Both sides must have values at a fallback level for that level to be used. `baseTitle` alone has no effect.
- The swap icon reverses comparison direction and label order; Shift+D also works outside embedded mode. The icon is highlighted when inverted. Original current/base inputs are retained. The browser-tab title does not swap.
- Outside embedded mode, D toggles comparison display when a base is loaded or opens a base-file picker otherwise. With comparison hidden, the original current profile and ordinary heading are shown.

## Prefix rules

Each `ignoreNamespace` value matches the exact declaring namespace and its dot-separated descendants in structured method metadata. Matching is case-sensitive. The viewer trims surrounding whitespace and skips empty values. A match on the leaf excludes that sample from active weight. A matching frame can still appear as a caller and carry the weight of samples with a retained leaf.

Source-link and color rules match an exact prefix or that prefix followed by a dot. Trailing dots in configured prefixes are removed. Matching is case-sensitive and the first matching rule wins, not the longest prefix.

Overlapping prefixes are supported. Put specific rules before broader fallbacks:

```js
params.append('colorFamily', 'Abc.Xxx.Yyy=orange')
params.append('colorFamily', 'Abc.Xxx=gold')
```

This makes `Abc.Xxx.Yyy` and its descendants orange, and the rest of `Abc.Xxx` gold. Reversing the rules makes both gold because the broader rule matches first. The same ordering applies to `sourceLink` rules.

Managed color rules match the declaring type; native rules match the normalized module basename (lowercase, without `.so` and version suffixes or `.dll`/`.exe`/`.sys`/`.dylib`). Unknown frames remain gray. System defaults are purple for `System`, black/charcoal for kernel/syscalls, libc and Windows equivalents. Black, gray, purple, and explicitly chosen families are excluded from automatic rotation. Explicit rules may share families; automatic assignment recycles unreserved families, falling back to gray if none remain.

## Example

```js
const params = new URLSearchParams({
  embedded: '',
  profileURL: 'https://profiles.example/current.pcl',
  baseProfileURL: 'https://profiles.example/base.pcl',
  title: 'Optimized',
  baseTitle: 'Baseline',
  view: 'sandwich',
  theme: 'dark',
})
params.append('sourceLink', 'Abc=https://source.example/find?q=%s')
params.append('colorFamily', 'Abc=gold')
params.append('ignoreNamespace', 'Bench.Setup')
params.append('ignoreNamespace', 'Bench.Driver')
const viewerURL = `https://viewer.example/?${params}`
```
