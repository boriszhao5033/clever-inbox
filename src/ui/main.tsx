import "./styles.css";
import { mountApp } from "./bootstrap";

const container = document.getElementById("root");

if (container === null) {
  throw new Error("Root container is missing.");
}

void mountApp(container);
