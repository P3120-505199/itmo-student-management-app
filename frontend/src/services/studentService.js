import { api } from "./api.js";

export function getStudents() {
    return api.get("/students");
}

export function queryStudents(query = {}, options = {}) {
    return api.query("/students", query, options);
}

export function getStudentById(id) {
    return api.get(`/students/${id}`);
}

export function createStudent(student) {
    return api.post("/students", student);
}

export function updateStudent(id, student, version) {
    return api.put(`/students/${id}`, student, {
        headers: { "If-Match": String(version) }
    });
}

export function patchStudent(id, student, version) {
    return api.patch(`/students/${id}`, student, {
        headers: { "If-Match": String(version) }
    });
}

export function deleteStudent(id) {
    return api.delete(`/students/${id}`);
}