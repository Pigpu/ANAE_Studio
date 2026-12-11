import { createApp } from "vue";
import "../fx/themes/base.css";
import "../fx/themes/tokens.css";
import PythonSdkDocsApp from "./PythonSdkDocsApp.vue";

const mountTarget = document.getElementById("app");
if (mountTarget === null) {
  throw new Error("Missing #app mount point for ANAE Python SDK documentation.");
}

createApp(PythonSdkDocsApp).mount(mountTarget);
