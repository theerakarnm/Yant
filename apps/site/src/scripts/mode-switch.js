(() => {
  var m = (q) => window.matchMedia(q);
  var r = m("(prefers-reduced-motion: reduce)"),
    b = m("(max-width: 760px)");
  function p() {
    var s = !!(window.CSS && CSS.supports && CSS.supports("animation-timeline: view()"));
    if (!s || r.matches) return "";
    return window.innerWidth > 760 ? "cine" : "lite";
  }
  function a() {
    var x = p(),
      c = document.documentElement.classList;
    c.toggle("cine", x === "cine");
    c.toggle("lite", x === "lite");
  }
  a();
  var h = () => {
    a();
  };
  if (r.addEventListener) {
    r.addEventListener("change", h);
    b.addEventListener("change", h);
  } else if (r.addListener) {
    r.addListener(h);
    b.addListener(h);
  }
})();
