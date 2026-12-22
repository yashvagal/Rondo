import { Brand } from "./components/Brand";
import { Home } from "./pages/Home";
import { Join } from "./pages/Join";

export function App() {
  const path = location.pathname;
  const m = /^\/(r|h)\/([a-z0-9-]{3,20})\/?$/.exec(path);
  if (m) return <Join code={m[2]} asHost={m[1] === "h"} />;
  if (path === "/" || path === "") return <Home />;
  return (
    <main className="center-note">
      <div>
        <Brand href="/" />
        <h1>This page doesn't exist.</h1>
        <p className="muted">If someone sent you a meeting link, open it exactly as they sent it.</p>
      </div>
    </main>
  );
}
