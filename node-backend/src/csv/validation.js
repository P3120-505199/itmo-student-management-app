import { CSV_HEADERS } from './constants.js';

export function validateHeaders(headers) {
  if (!Array.isArray(headers) || headers.length !== CSV_HEADERS.length ||
      headers.some((value, index) => value !== CSV_HEADERS[index])) {
    const error = new Error(`CSV заголовки должны быть: ${CSV_HEADERS.join(',')}`);
    error.code = 'INVALID_HEADERS';
    throw error;
  }
}

const integer = (value) => /^\d+$/.test(value) ? Number(value) : NaN;

export function validateStudentRow(values, today = new Date()) {
  const [fullNameRaw, isuRaw, groupRaw, dormRaw, roomRaw, dateRaw, foreignRaw, notesRaw] = values;
  const fullName = String(fullNameRaw ?? '').trim();
  const group = String(groupRaw ?? '').trim();
  const notes = String(notesRaw ?? '');
  const isuId = integer(String(isuRaw ?? '').trim());
  const dormitoryNumber = integer(String(dormRaw ?? '').trim());
  const roomNumber = integer(String(roomRaw ?? '').trim());
  const moveInDate = String(dateRaw ?? '').trim();
  const foreign = String(foreignRaw ?? '').trim().toLowerCase();
  const errors = [];

  if (!fullName || fullName.length > 255) errors.push('ФИО обязательно и должно содержать не более 255 символов');
  if (!Number.isInteger(isuId) || isuId < 100000 || isuId > 999999) errors.push('ИСУ должен быть шестизначным числом');
  if (!/^[A-Z][1-9][1-4][0-9]{2}$/.test(group)) errors.push('Некорректная группа');
  if (!Number.isInteger(dormitoryNumber) || dormitoryNumber < 1 || dormitoryNumber > 99) errors.push('Номер общежития должен быть от 1 до 99');
  if (!Number.isInteger(roomNumber) || roomNumber < 1 || roomNumber > 9999) errors.push('Номер комнаты должен быть от 1 до 9999');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(moveInDate) || Number.isNaN(Date.parse(`${moveInDate}T00:00:00Z`)) || new Date(`${moveInDate}T00:00:00Z`).toISOString().slice(0, 10) !== moveInDate) {
    errors.push('Дата заселения должна быть в формате YYYY-MM-DD');
  } else if (moveInDate >= today.toISOString().slice(0, 10)) errors.push('Дата заселения должна быть в прошлом');
  if (!['true', 'false'].includes(foreign)) errors.push('isForeign должен быть true или false');
  if (notes.length > 255) errors.push('Примечание должно содержать не более 255 символов');

  if (errors.length) return { valid: false, errors, isuId: Number.isFinite(isuId) ? isuId : null };
  return { valid: true, student: { fullName, isuId, group, dormitoryNumber, roomNumber, moveInDate, isForeign: foreign === 'true', notes } };
}
