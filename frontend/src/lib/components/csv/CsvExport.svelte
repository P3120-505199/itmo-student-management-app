<script>
    import { realtimeRequest, realtimeErrorMessage } from "../../../services/realtimeHttp.js";
    import "./CsvExport.css";
    let exporting = $state(false);
    let error = $state("");

    async function exportFile() {
        if (exporting) return;
        exporting = true; error = "";
        try {
            const response = await realtimeRequest("/csv/export");
            if (!response.ok) throw new Error(await realtimeErrorMessage(response));
            const url = URL.createObjectURL(await response.blob());
            const anchor = document.createElement("a");
            anchor.href = url; anchor.download = "students.csv"; anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (e) { error = e.message || "Не удалось выгрузить CSV"; }
        finally { exporting = false; }
    }
</script>

<section class="csv-card">
    <div class="csv-card-heading"><div><h2>Экспорт CSV</h2><p>Скачать полный список студентов, а не только текущую страницу.</p></div></div>
    <button class="csv-button" type="button" onclick={exportFile} disabled={exporting}>{exporting ? "Подготовка файла…" : "Скачать students.csv"}</button>
    {#if error}<p class="csv-alert csv-alert-error" role="alert">{error}</p>{/if}
</section>
