<script>
    import { realtimeRequest } from "../../../services/realtimeHttp.js";
    import "./CsvImport.css";
    let { onReport = () => {}, onError = () => {} } = $props();
    let selectedFile = $state(null);
    let importing = $state(false);

    function downloadTemplate() {
        const content = "fullName,isuId,group,dormitoryNumber,roomNumber,moveInDate,isForeign,notes\r\n";
        const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" }));
        const anchor = document.createElement("a"); anchor.href = url; anchor.download = "students-template.csv"; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function importFile() {
        if (!selectedFile || importing) return;
        importing = true; onReport(null); onError("");
        try {
            const response = await realtimeRequest("/csv/import", {
                method: "POST", headers: { "Content-Type": "text/csv; charset=utf-8" }, body: selectedFile
            });
            const payload = await response.json().catch(() => null);
            if (payload && (response.ok || payload.processed !== undefined)) onReport(payload);
            if (!response.ok && payload?.processed === undefined) onError(payload?.message || `Импорт завершился с ошибкой (${response.status})`);
        } catch (e) { onError(e.message || "Не удалось выполнить импорт"); }
        finally { importing = false; }
    }
</script>

<section class="csv-card">
    <div class="csv-card-heading"><div><h2>Импорт CSV</h2><p>Добавляет новых студентов. Существующие записи не перезаписываются.</p></div></div>
    <div class="csv-hint">UTF-8, разделитель — запятая, максимальный размер — 10 МБ. Поддерживаются кавычки, запятые и переносы строк внутри значений. Дата заселения — YYYY-MM-DD и должна быть в прошлом.</div>
    <div class="csv-controls">
        <label class="csv-file-label"><span>Выберите CSV-файл</span><input type="file" accept=".csv,text/csv" onchange={(event) => { selectedFile = event.currentTarget.files?.[0] ?? null; onReport(null); }} /></label>
        {#if selectedFile}<span class="csv-file-name">{selectedFile.name} · {(selectedFile.size / 1024).toFixed(1)} КБ</span>{/if}
    </div>
    <div class="csv-actions">
        <button class="csv-button" type="button" onclick={importFile} disabled={!selectedFile || importing || selectedFile.size > 10 * 1024 * 1024}>{importing ? "Импорт выполняется…" : "Импортировать"}</button>
        <button class="csv-button csv-button-secondary" type="button" onclick={downloadTemplate} disabled={importing}>Скачать шаблон</button>
    </div>
    {#if selectedFile?.size > 10 * 1024 * 1024}<p class="csv-alert csv-alert-error">Файл превышает ограничение 10 МБ.</p>{/if}
</section>
