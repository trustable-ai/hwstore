import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { notifyAppLoad } from "./lib/notify";
import "./index.css";

// Notify the platform about this app load (visitor origin + browser user agent).
notifyAppLoad();

createRoot(document.getElementById("root")!).render(<App />);
