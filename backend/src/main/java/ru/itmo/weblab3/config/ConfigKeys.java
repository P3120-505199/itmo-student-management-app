package ru.itmo.weblab3.config;

public final class ConfigKeys {
    public static final String JWT_SECRET = "JWT_SECRET";
    public static final String JWT_ACCESS_TTL_SECONDS = "JWT_ACCESS_TTL_SECONDS";
    public static final String JWT_REFRESH_TTL_SECONDS = "JWT_REFRESH_TTL_SECONDS";

    public static final String ADMIN_USERNAME = "ADMIN_USERNAME";
    public static final String ADMIN_PASSWORD = "ADMIN_PASSWORD";
    public static final String ADMIN_EMAIL = "ADMIN_EMAIL";

    /** Shared secret of the internal Java <-> Node.js Outbox channel (not a JWT). */
    public static final String INTERNAL_SERVICE_TOKEN = "INTERNAL_SERVICE_TOKEN";

    private ConfigKeys() {}
}