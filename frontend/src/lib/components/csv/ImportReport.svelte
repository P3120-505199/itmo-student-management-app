<script>
    import "./ImportReport.css";
    let { report } = $props();
</script>

{#if report}
    <section class="csv-card csv-report" aria-live="polite">
        <h2>Отчёт об импорте</h2>
        <p class:csv-status-interrupted={report.status === "interrupted"} class="csv-status">{report.status === "completed" ? "Импорт завершён" : "Импорт прерван"}{#if report.reason} · {report.reason}{/if}</p>
        <div class="csv-stats">
            <div><strong>{report.processed}</strong><span>Обработано</span></div><div><strong>{report.created}</strong><span>Создано</span></div><div><strong>{report.skipped}</strong><span>Пропущено</span></div><div><strong>{report.failed}</strong><span>Ошибки</span></div><div><strong>{report.unknown}</strong><span>Неизвестно</span></div>
        </div>
        {#if report.errors?.length}
            <h3>Ошибки и пропуски</h3><div class="csv-table-wrap"><table class="csv-table"><thead><tr><th>Строка</th><th>ИСУ</th><th>Код</th><th>Описание</th></tr></thead><tbody>
                {#each report.errors as item, index (index)}<tr><td>{item.row ?? "—"}</td><td>{item.isuId ?? "—"}</td><td>{item.code}</td><td>{item.message}</td></tr>{/each}
            </tbody></table></div>
            {#if report.errorsTruncated}<p class="csv-muted">Показаны первые 100 ошибок.</p>{/if}
        {:else}<p class="csv-muted">Ошибок нет.</p>{/if}
    </section>
{/if}
