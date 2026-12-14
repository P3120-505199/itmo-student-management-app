<script>
    import { isAdmin } from "../../stores/authStore.js";
    import CsvImport from "../../lib/components/csv/CsvImport.svelte";
    import CsvExport from "../../lib/components/csv/CsvExport.svelte";
    import ImportReport from "../../lib/components/csv/ImportReport.svelte";
    import "./csv.css";

    let report = $state(null);
    let error = $state("");
</script>

<section class="csv-page">
    <header class="csv-heading"><div><h1>Импорт и экспорт студентов</h1><p>Обмен данными со списком студентов в формате CSV.</p></div></header>
    {#if error}<p class="csv-page-error" role="alert">{error}</p>{/if}
    <CsvExport />
    {#if $isAdmin}
        <CsvImport onReport={(value) => report = value} onError={(value) => error = value} />
        <ImportReport {report} />
    {/if}
</section>
