import { createApp } from "vue";
import "./main.css";
import App from "./App.vue";
import { syncLanguage } from "./i18n.js";
syncLanguage();
window.addEventListener("languagechange", syncLanguage);
createApp(App).mount("#app");
