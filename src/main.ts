import { Game } from "./core/Game";
import "./styles/main.css";
import "./styles/hud.css";

const container = document.querySelector<HTMLElement>("#app") ?? document.body;
const game = new Game(container);
game.start();

// Dev-only handle for debugging in the browser console.
if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
