import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import { registerWorker } from "./pwa.js";
import "./fonts.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

registerWorker();
