function rejectDatabaseBinKey(key, res) {
    if (key !== 'database/database.bin') return false;
    res.status(400).json({
        error: 'database.bin cannot be accessed through the asset API',
        code: 'DATABASE_BIN_PROJECTION_ONLY',
    });
    return true;
}

export { rejectDatabaseBinKey };
