import { Game } from "./core/Game";
import "./styles/main.css";
import "./styles/hud.css";

const container = document.querySelector<HTMLElement>("#app") ?? document.body;

// Let the boot screen paint before the (synchronous) world planning starts.
requestAnimationFrame(() =>
  setTimeout(() => {
    const game = new Game(container);
    document.querySelector("#boot")?.remove();
    game.start();
    // Dev-only handle for debugging in the browser console.
    if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
  }, 0),
);
