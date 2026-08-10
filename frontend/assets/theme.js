/**
 * Chirp — shared UI utilities.
 * Theme toggle logic used by both login.html and index.html.
 */

const THEME_KEY = "chirp-theme";

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);

  document.querySelectorAll("[data-theme-icon]").forEach((el) => {
    el.textContent = theme === "dark" ? "🌙" : "☀️";
  });
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const theme = saved || "dark"; // dark is the spec'd default
  applyTheme(theme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  applyTheme(current === "dark" ? "light" : "dark");
}

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", toggleTheme);
  });
});