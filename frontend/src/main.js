import { mount } from "svelte";

import App from "./App.svelte";
import {
    initAuth
} from "./services/authService.js";
import {
    flash
} from "./stores/flashStore.js";
import { startRealtime, stopRealtime } from "./services/realtime.js";
import { isAdmin } from "./stores/authStore.js";


await initAuth({
    onSessionExpired: () =>
        flash.set(
            "Сессия истекла. Войдите заново"
        )
});

isAdmin.subscribe(enabled => enabled ? startRealtime() : stopRealtime());

const app = mount(App, {
    target: document.getElementById("app")
});


export default app;