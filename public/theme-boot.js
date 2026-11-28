// Sets light or dark (<html data-theme>) and the theme colour before the
// page first paints, so neither flashes while the app loads. It reads the
// device's last choices, which the app writes (src/models/theme.ts and
// src/models/themeColour.ts): "em.theme.device" ("system", "light" or
// "dark") and "em.theme.colourVars" (the colour variables for each theme,
// as JSON). Once someone signs in, the app applies their own (useTheme).
// First, since it runs before the app, it renames every key the app kept
// as "bb.…" (for Budget Buddy) until v0.59.0 to "em.…", keeping an "em."
// key that is already there, so no one's choices are lost.
// A plain script, not a module, so it runs at once; served from the app's
// own origin, as the Content Security Policy requires.
(function () {
  var root = document.documentElement;
  var choice = null;
  var vars = null;
  try {
    var old = [];
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && key.indexOf("bb.") === 0) old.push(key);
    }
    for (var j = 0; j < old.length; j++) {
      var next = "em." + old[j].slice(3);
      if (localStorage.getItem(next) === null) {
        localStorage.setItem(next, localStorage.getItem(old[j]));
      }
      localStorage.removeItem(old[j]);
    }
  } catch (e) {
    // Storage blocked: nothing to rename.
  }
  try {
    choice = localStorage.getItem("em.theme.device");
    vars = JSON.parse(localStorage.getItem("em.theme.colourVars") || "null");
  } catch (e) {
    // Storage blocked or unreadable: follow the device, in purple.
  }
  var dark =
    choice === "dark" ||
    (choice !== "light" &&
      typeof matchMedia === "function" &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  var theme = dark ? "dark" : "light";
  root.setAttribute("data-theme", theme);
  var set = vars && vars[theme];
  if (set && typeof set === "object") {
    for (var name in set) {
      if (/^--[\w-]+$/.test(name) && typeof set[name] === "string") {
        root.style.setProperty(name, set[name]);
      }
    }
  }
})();
