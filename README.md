# 413solution.com

Source for the 413 Solution LLC marketing site. Static HTML, CSS and JavaScript. No build step, no framework, no server-side code.

## Deployment

Hosted on Vercel. Pushing to `main` deploys automatically.

| | |
|---|---|
| Production branch | `main` |
| Vercel project | `413solution-www` |
| Build | none, files are served as-is |

Rolling back is done from the Vercel dashboard, which keeps every previous deployment.

## Layout

```
*.html          pages, served at /<name>.html
css/site.css    all styling
js/site.js      scroll reveal, menu, stat counters
image/          only assets actually referenced by a page
vercel.json     legacy URL redirects and cache headers
sitemap.xml     must be updated when a page is added or removed
robots.txt
llms.txt        summary for AI crawlers
og-image-v2.png social preview card, referenced by every page's og:image
favicon.ico, favicon-32.png, apple-touch-icon.png   browser and home-screen icons
```

## Conventions

- URLs keep their `.html` extension. `cleanUrls` is off in `vercel.json` on purpose, because the sitemap and existing inbound links use the extension.
- Legacy URLs from the previous site are redirected in `vercel.json`, not in a `_redirects` file. The Cloudflare-format `_redirects` file the old host carried was never read by Apache and did nothing.
- Photographs and maps in `image/` are WebP. Give every `<img>` its real `width` and `height` so the page does not shift as it loads.
- Headings go down one level at a time (`h1`, `h2`, `h3`). Use `class="h4"` or `class="h3"` when a heading should look smaller than its level.
- Small blue text on a light background uses `--blue-dark`. `--blue` is for large numbers, buttons and lines.
- `js/site.js` loads Vercel Web Analytics on every page and counts a click on the sample report as a visit to `/sample-report-download`. It only counts when Web Analytics is on in the Vercel project.
- `image/` holds only files a page actually links to. Unreferenced assets are deleted rather than left in place.
- The contact form posts through EmailJS from the browser. The key in `contact.html` is a publishable key and is public by design.

## Walkthrough test page

`walkthrough-test.html` is an unlisted, noindex test page for a scroll-driven 3D building walkthrough. It is not in the nav or the sitemap.

- `js/walkthrough.js` holds the scene, the camera keyframes and every animation, all driven by one number: position along the walk, 0 to `LEN` (1.08). One unit is ten screens of scroll, so the height in `css/walkthrough.css` has to match (`1080vh`).
- `KF` is the camera path, `LABELS` the tags and when each one shows, `TIPS` the plain-language text behind each tag, `STEPS` the eight stops the arrows and the segmented bar go to.
- After moving anything, open the page and run `__walk.collisions()` in the browser console. It walks the whole path and lists every spot where the camera would be inside something. An empty list is a pass.
- `css/walkthrough.css` holds the sticky stage and the on-screen step readout.
- `js/vendor/three.module.min.js` is three.js r170 (MIT), vendored so the page has no third-party runtime dependency.

## Adding a page

1. Create `<name>.html`, copying the nav and footer from an existing page.
2. Add the link to the footer on every other page, and to the menu group it belongs in.
3. Add the URL to `sitemap.xml`.
4. Commit and push.

The menu is five items plus the Scope a Pilot button. How It Works and About are `<details>` groups that hold the other pages, so a new page goes inside a group instead of adding a sixth item. At 1100px and below the whole menu moves behind the toggle.

## Page layout

- The home page has six sections in this order: building image and headline, program numbers, one real survey record, what is and is not delivered, how it works, who it is for.
- The survey record on the home page copies its photo and five values from the published sample report. If the report changes, change both.
- Each fact lives on one page: delivery steps on How We Deliver, formats and field dictionary on Sample Report, program detail on Results. Other pages link there instead of repeating it.
- The field dictionary table on `deliverables.html` turns into stacked blocks at 900px and below, so nothing scrolls sideways.

## Walkthrough placement

- The full walkthrough sits on `what-we-collect.html` directly below the hero (`#walkthrough`).
- The hero on `index.html` shows a still of the building that links to it, so the home page loads none of the 3D code.
- The step readout shows "8 steps, Start" on the opening shot and "8 steps, Complete" on the closing screen (`data-walk-end`), which carries the sample report button.
- `lead: true` on an entry in `LABELS` shows the field name on phones, where only the value is shown otherwise. Use it when the value alone is unclear.
- `image/walkthrough-poster-v2.webp` and `-poster-tall-v2.webp` are stills of the opening shot shown while the live scene starts, and `walkthrough-teaser-v3.webp` and `walkthrough-teaser-phone-v3.webp` are the home page stills. Re-render them if the building or opening camera changes, and give them a new version number, because images are cached for a year.
- `js/vendor/` is cached for a year. If the 3D library is ever updated, give the file a new name.
- `walkthrough-test.html` is the unlisted working copy.
