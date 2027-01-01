"""Unified error envelope and handlers."""
from flask import jsonify, request
from werkzeug.exceptions import HTTPException


class ApiError(Exception):
    def __init__(self, status, code, message, details=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details


def error_response(status, code, message, details=None):
    body = {"error": {"code": code, "message": message}}
    if details:
        body["error"]["details"] = details
    return jsonify(body), status


def bad(message, field=None):
    raise ApiError(400, "VALIDATION_ERROR", message, {"field": field} if field else None)


def not_found(message="Not found."):
    raise ApiError(404, "NOT_FOUND", message)


def conflict(message, code="CONFLICT"):
    raise ApiError(409, code, message)


def semantic(message):
    raise ApiError(422, "SEMANTIC_RULE_VIOLATION", message)


_HTTP_CODES = {
    400: "VALIDATION_ERROR",
    401: "UNAUTHENTICATED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    409: "CONFLICT",
    413: "PAYLOAD_TOO_LARGE",
    429: "RATE_LIMITED",
}


def init_app(app):
    @app.errorhandler(ApiError)
    def handle_api_error(err):
        if request.path.startswith("/api/"):
            return error_response(err.status, err.code, err.message, err.details)
        return err.message, err.status

    @app.errorhandler(HTTPException)
    def handle_http_error(err):
        if request.path.startswith("/api/"):
            code = _HTTP_CODES.get(err.code, "HTTP_ERROR")
            message = err.description or "Request failed."
            return error_response(err.code, code, message)
        return err

    @app.errorhandler(Exception)
    def handle_unexpected(err):
        if app.config.get("TESTING") or app.config.get("PROPAGATE_EXCEPTIONS"):
            raise err
        app.logger.exception("Unhandled error")
        if request.path.startswith("/api/"):
            return error_response(500, "INTERNAL_ERROR", "Something went wrong.")
        return "Something went wrong.", 500
