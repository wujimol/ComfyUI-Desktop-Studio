import { app } from "../../scripts/app.js";

app.registerExtension({
    name: "ComfyUI.DesktopStudio.Launcher",
    setup() {
        if (document.getElementById("cds-desktop-launcher")) return;
        const btn = document.createElement("a");
        btn.id = "cds-desktop-launcher";
        btn.href = "/studio";
        btn.textContent = "💻 极简画室";
        btn.title = "打开 Desktop Studio 电脑极简三栏生图界面";
        Object.assign(btn.style, {
            position: "fixed",
            right: "110px",
            bottom: "14px",
            zIndex: "9999",
            padding: "7px 12px",
            borderRadius: "999px",
            background: "rgba(24, 24, 36, 0.88)",
            color: "#e9e5ff",
            border: "1px solid rgba(179, 157, 255, 0.35)",
            fontSize: "12px",
            fontWeight: "600",
            textDecoration: "none",
            backdropFilter: "blur(8px)",
            boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
            transition: "transform 0.15s ease, background 0.15s ease",
        });
        btn.addEventListener("mouseenter", () => {
            btn.style.background = "rgba(139, 92, 246, 0.9)";
            btn.style.transform = "translateY(-1px)";
        });
        btn.addEventListener("mouseleave", () => {
            btn.style.background = "rgba(24, 24, 36, 0.88)";
            btn.style.transform = "translateY(0)";
        });
        document.body.appendChild(btn);
    },
});
