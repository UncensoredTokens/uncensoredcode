(function () {
  try {
    var saved = window.localStorage.getItem("uncensoredcode.theme");
    var mode = saved === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", mode);
    document.documentElement.style.colorScheme = mode;
    var colorMeta = document.querySelector('meta[name="theme-color"]');
    if (colorMeta) colorMeta.setAttribute("content", mode === "dark" ? "#0A0B0E" : "#F5F6F8");
  } catch (e) {}
})();
