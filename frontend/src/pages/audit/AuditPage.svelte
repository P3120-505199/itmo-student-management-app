<script>
    import { onMount } from "svelte";
    import { realtimeRequest, realtimeErrorMessage } from "../../services/realtimeHttp.js";
    import "./audit.css";
    let page = $state(0);
    const size = 20;
    let type = $state("");
    let actor = $state("");
    let data = $state({ items: [], total: 0, page: 0, size });
    let loading = $state(false);
    let error = $state("");
    const labels = { STUDENT_CREATED: "Создание", STUDENT_UPDATED: "Изменение", STUDENT_DELETED: "Удаление", STUDENT_RESTORED: "Восстановление", STUDENT_BASELINED: "Начальный снимок" };

    async function load() {
        loading = true; error = "";
        try {
            const query = new URLSearchParams({ page: String(page), size: String(size) });
            if (type) query.set("type", type);
            if (actor.trim()) query.set("actor", actor.trim());
            const response = await realtimeRequest(`/audit?${query}`);
            if (!response.ok) throw new Error(await realtimeErrorMessage(response));
            data = await response.json();
        } catch (e) { error = e.message || "Не удалось загрузить журнал"; }
        finally { loading = false; }
    }
    function applyFilters() { page = 0; load(); }
    function changePage(next) { page = next; load(); }
    onMount(() => { void load(); });
</script>

<section class="audit-page">
    <header class="audit-heading"><div><h1>Журнал действий</h1><p>История успешных операций со студентами.</p></div><button class="audit-button secondary" type="button" onclick={load} disabled={loading}>Обновить</button></header>
    <section class="audit-filters">
        <label>Действие<select bind:value={type} onchange={applyFilters}><option value="">Все действия</option><option value="STUDENT_CREATED">Создание</option><option value="STUDENT_UPDATED">Изменение</option><option value="STUDENT_DELETED">Удаление</option><option value="STUDENT_RESTORED">Восстановление</option><option value="STUDENT_BASELINED">Начальный снимок</option></select></label>
        <label>Пользователь<input bind:value={actor} placeholder="Имя пользователя" onkeydown={(event) => event.key === "Enter" && applyFilters()} /></label>
        <button class="audit-button" type="button" onclick={applyFilters} disabled={loading}>Применить</button>
    </section>
    {#if error}<p class="audit-error" role="alert">{error}</p>{/if}
    <div class="audit-table-wrap"><table class="audit-table">
        <thead><tr><th>Дата и время</th><th>Пользователь</th><th>Действие</th><th>ID</th><th>ИСУ</th><th>ФИО</th></tr></thead>
        <tbody>
            {#if loading && data.items.length === 0}<tr><td colspan="6" class="audit-empty">Загрузка…</td></tr>
            {:else if data.items.length === 0}<tr><td colspan="6" class="audit-empty">Записей не найдено.</td></tr>
            {:else}{#each data.items as item (item.eventId)}<tr><td>{new Date(item.occurredAt).toLocaleString("ru-RU")}</td><td>{item.actor}</td><td>{labels[item.type] ?? item.type}</td><td>{item.student?.id ?? "—"}</td><td>{item.student?.isuId ?? "—"}</td><td>{item.student?.fullName ?? "—"}</td></tr>{/each}{/if}
        </tbody>
    </table></div>
    <footer class="audit-pagination"><span>Всего записей: {data.total}</span><div><button class="audit-button secondary" type="button" onclick={() => changePage(page - 1)} disabled={page === 0 || loading}>Назад</button><span>Страница {page + 1} из {Math.max(1, Math.ceil(data.total / size))}</span><button class="audit-button secondary" type="button" onclick={() => changePage(page + 1)} disabled={(page + 1) * size >= data.total || loading}>Вперёд</button></div></footer>
</section>
