<?php
declare(strict_types=1);

// Copyright (C) 2026 Billy Wilcosky

ini_set('display_errors', '0');
ini_set('log_errors', '1');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');

const DATA_VERSION = 1;
const MAX_BODY_BYTES = 5_000_000;

function respond(int $status, array $payload): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function secureRequest(): bool
{
    if (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off') {
        return true;
    }
    return in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true);
}

function startSession(): void
{
    $https = secureRequest();
    session_name('friction_log');
    session_set_cookie_params([
        'lifetime' => 604800,
        'path' => '/',
        'secure' => $https,
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    session_start();

    if (isset($_SESSION['expires_at']) && (int)$_SESSION['expires_at'] < time()) {
        $_SESSION = [];
        session_regenerate_id(true);
    }
    if (isset($_SESSION['user_id']) && !isset($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
    if (!isset($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
}

function database(): PDO
{
    if (!extension_loaded('pdo_sqlite')) {
        throw new RuntimeException('SQLite support is unavailable.');
    }
    $documentRoot = rtrim((string)($_SERVER['DOCUMENT_ROOT'] ?? ''), DIRECTORY_SEPARATOR);
    $defaultDirectory = $documentRoot !== ''
        ? dirname($documentRoot) . DIRECTORY_SEPARATOR . 'friction-log-private-data'
        : __DIR__ . '/private-data';
    $directory = getenv('FRICTION_LOG_DATA_DIR') ?: $defaultDirectory;
    if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) {
        throw new RuntimeException('Could not create private data directory.');
    }
    @chmod($directory, 0700);
    $db = new PDO('sqlite:' . $directory . '/friction-log.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    $db->exec('PRAGMA foreign_keys = ON');
    $db->exec('PRAGMA busy_timeout = 5000');
    $db->exec('PRAGMA journal_mode = WAL');
    $db->exec('PRAGMA synchronous = NORMAL');
    $db->exec(
        'CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            username_key TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS user_data (
            user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            data_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS app_meta (
            meta_key TEXT PRIMARY KEY,
            meta_value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS rate_limits (
            rate_key TEXT PRIMARY KEY,
            window_start INTEGER NOT NULL,
            attempts INTEGER NOT NULL
        );'
    );
    $db->exec('CREATE INDEX IF NOT EXISTS idx_rate_limits_window_start ON rate_limits(window_start)');
    $columns = $db->query('PRAGMA table_info(user_data)')->fetchAll();
    if (!in_array('revision', array_column($columns, 'name'), true)) {
        $db->exec('ALTER TABLE user_data ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
    }
    $db->exec('PRAGMA journal_mode = WAL');
    @chmod($directory . '/friction-log.sqlite', 0600);

    $key = $db->query("SELECT meta_value FROM app_meta WHERE meta_key = 'rate_key'")->fetchColumn();
    if (!is_string($key)) {
        $insert = $db->prepare('INSERT OR IGNORE INTO app_meta (meta_key, meta_value) VALUES (?, ?)');
        $insert->execute(['rate_key', bin2hex(random_bytes(32))]);
    }
    $dummyHash = $db->query("SELECT meta_value FROM app_meta WHERE meta_key = 'dummy_password_hash'")->fetchColumn();
    if (!is_string($dummyHash)) {
        $insert = $db->prepare('INSERT OR IGNORE INTO app_meta (meta_key, meta_value) VALUES (?, ?)');
        $insert->execute(['dummy_password_hash', password_hash(bin2hex(random_bytes(32)), PASSWORD_DEFAULT)]);
    }
    return $db;
}

function rateKey(PDO $db, string $purpose): string
{
    $secret = (string)$db->query("SELECT meta_value FROM app_meta WHERE meta_key = 'rate_key'")->fetchColumn();
    return hash_hmac('sha256', $purpose . '|' . ($_SERVER['REMOTE_ADDR'] ?? 'unknown'), $secret);
}

function checkRate(PDO $db, string $purpose, int $limit, int $window): void
{
    $key = rateKey($db, $purpose);
    $now = time();
    if (random_int(1, 100) === 1) {
        $cleanup = $db->prepare('DELETE FROM rate_limits WHERE window_start < ?');
        $cleanup->execute([$now - 86400]);
    }
    $stmt = $db->prepare(
        'INSERT INTO rate_limits (rate_key, window_start, attempts) VALUES (:key, :now, 1)
         ON CONFLICT(rate_key) DO UPDATE SET
           window_start = CASE WHEN :now - window_start >= :window THEN :now ELSE window_start END,
           attempts = CASE WHEN :now - window_start >= :window THEN 1 ELSE attempts + 1 END'
    );
    $stmt->execute(['key' => $key, 'now' => $now, 'window' => $window]);
    $check = $db->prepare('SELECT attempts, window_start FROM rate_limits WHERE rate_key = ?');
    $check->execute([$key]);
    $row = $check->fetch();
    if ((int)$row['attempts'] > $limit) {
        header('Retry-After: ' . max(1, (int)$row['window_start'] + $window - $now));
        respond(429, ['error' => 'Too many attempts. Wait a while before trying again.']);
    }
}

function requireSameOrigin(): void
{
    if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') {
        respond(403, ['error' => 'Request was not accepted.']);
    }
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin !== '') {
        $originHost = parse_url($origin, PHP_URL_HOST);
        $originScheme = parse_url($origin, PHP_URL_SCHEME);
        $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
        $requestScheme = (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off') ? 'https' : 'http';
        if (!is_string($originHost) || !is_string($originScheme) ||
            strtolower($originHost) . (parse_url($origin, PHP_URL_PORT) ? ':' . parse_url($origin, PHP_URL_PORT) : '') !== $host ||
            strtolower($originScheme) !== $requestScheme) {
            respond(403, ['error' => 'Request was not accepted.']);
        }
    }
}

function requireCsrf(): void
{
    $token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($token) || !isset($_SESSION['csrf']) || !hash_equals((string)$_SESSION['csrf'], $token)) {
        respond(403, ['error' => 'Your session expired. Refresh the page and try again.']);
    }
}

function requestJson(): array
{
    $length = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($length > MAX_BODY_BYTES) {
        respond(413, ['error' => 'Request is too large.']);
    }
    $raw = file_get_contents('php://input', false, null, 0, MAX_BODY_BYTES + 1);
    if (!is_string($raw) || strlen($raw) > MAX_BODY_BYTES) {
        respond(413, ['error' => 'Request is too large.']);
    }
    $input = json_decode($raw, true, 64);
    if (!is_array($input)) {
        respond(400, ['error' => 'Request must contain valid JSON.']);
    }
    return $input;
}

function validateData(mixed $value): array
{
    if (!is_array($value) || ($value['version'] ?? null) !== DATA_VERSION ||
        !isset($value['activities'], $value['entries'], $value['settings']) ||
        !is_array($value['activities']) || !array_is_list($value['activities']) ||
        !is_array($value['entries']) || !array_is_list($value['entries']) ||
        !is_array($value['settings']) || count($value['activities']) > 500 || count($value['entries']) > 20000) {
        respond(422, ['error' => 'Activity data has an invalid structure or exceeds its size limit.']);
    }
    $activityIds = [];
    $names = [];
    $activities = [];
    foreach ($value['activities'] as $activity) {
        if (!is_array($activity) || !is_string($activity['id'] ?? null) ||
            !is_string($activity['name'] ?? null) || !is_string($activity['category'] ?? null) ||
            !is_int($activity['minutes'] ?? null) || $activity['minutes'] < 1 || $activity['minutes'] > 600 ||
            !is_bool($activity['isDefault'] ?? null) ||
            trim($activity['id']) === '' || trim($activity['name']) === '' ||
            strlen($activity['id']) > 128 || strlen($activity['name']) > 320 ||
            strlen($activity['category']) > 240) {
            respond(422, ['error' => 'Activity data contains an invalid activity.']);
        }
        $id = trim($activity['id']);
        $name = trim($activity['name']);
        $nameKey = strtolower($name);
        if (isset($activityIds[$id]) || isset($names[$nameKey])) {
            respond(422, ['error' => 'Activity data contains duplicate IDs or names.']);
        }
        $activityIds[$id] = true;
        $names[$nameKey] = true;
        $activities[] = [
            'id' => $id,
            'name' => $name,
            'category' => trim($activity['category']),
            'minutes' => $activity['minutes'],
            'isDefault' => $activity['isDefault'],
        ];
    }

    $entryIds = [];
    $entries = [];
    foreach ($value['entries'] as $entry) {
        if (!is_array($entry) || !is_string($entry['id'] ?? null) || trim($entry['id']) === '' ||
            !is_string($entry['activityId'] ?? null) || !is_string($entry['name'] ?? null) ||
            trim($entry['name']) === '' || !is_string($entry['category'] ?? null) ||
            trim($entry['category']) === '' || !is_int($entry['minutes'] ?? null) ||
            $entry['minutes'] < 1 || $entry['minutes'] > 600 ||
            !is_int($entry['count'] ?? null) || $entry['count'] < 1 || $entry['count'] > 10000 ||
            !is_string($entry['reason'] ?? null) || strlen($entry['reason']) > 100 ||
            !is_string($entry['note'] ?? null) || strlen($entry['note']) > 2000 ||
            (!is_int($entry['timestamp'] ?? null) && !is_float($entry['timestamp'] ?? null)) ||
            !is_finite((float)$entry['timestamp']) || $entry['timestamp'] < 0 ||
            $entry['timestamp'] > 8640000000000000 || strlen($entry['id']) > 128 ||
            strlen($entry['name']) > 320 || strlen($entry['category']) > 240) {
            respond(422, ['error' => 'Activity data contains an invalid entry.']);
        }
        $id = trim($entry['id']);
        if (isset($entryIds[$id])) {
            respond(422, ['error' => 'Activity data contains duplicate entry IDs.']);
        }
        $entryIds[$id] = true;
        $entries[] = [
            'id' => $id,
            'activityId' => $entry['activityId'],
            'name' => $entry['name'],
            'category' => $entry['category'],
            'minutes' => $entry['minutes'],
            'count' => $entry['count'],
            'reason' => $entry['reason'],
            'note' => $entry['note'],
            'timestamp' => $entry['timestamp'],
        ];
    }

    $ranges = ['this-month', 'last-month', '90-days', 'this-year', 'all-time', 'custom'];
    $settings = $value['settings'];
    $dashboardRange = $settings['dashboardRange'] ?? 'this-month';
    $customFrom = $settings['customFrom'] ?? '';
    $customTo = $settings['customTo'] ?? '';
    if (!in_array($dashboardRange, $ranges, true) || !is_string($customFrom) || !is_string($customTo) ||
        ($customFrom !== '' && !validDate($customFrom)) || ($customTo !== '' && !validDate($customTo)) ||
        ($customFrom !== '' && $customTo !== '' && $customFrom > $customTo)) {
        respond(422, ['error' => 'Activity data contains invalid settings.']);
    }
    return [
        'version' => DATA_VERSION,
        'activities' => $activities,
        'entries' => $entries,
        'settings' => ['dashboardRange' => $dashboardRange, 'customFrom' => $customFrom, 'customTo' => $customTo],
    ];
}

function validDate(string $value): bool
{
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
    return $date !== false && $date->format('Y-m-d') === $value;
}

function accountData(PDO $db, int $userId): array
{
    $stmt = $db->prepare('SELECT data_json, revision FROM user_data WHERE user_id = ?');
    $stmt->execute([$userId]);
    $row = $stmt->fetch();
    return [
        'hasData' => is_array($row),
        'revision' => is_array($row) ? (int)$row['revision'] : 0,
        'data' => is_array($row) ? json_decode($row['data_json'], true) : null,
    ];
}

function authenticatedUser(PDO $db): array
{
    if (!isset($_SESSION['user_id'], $_SESSION['username'])) {
        respond(401, ['error' => 'Sign in to continue.']);
    }
    $stmt = $db->prepare('SELECT id, username FROM users WHERE id = ?');
    $stmt->execute([(int)$_SESSION['user_id']]);
    $user = $stmt->fetch();
    if (!$user) {
        $_SESSION = [];
        session_regenerate_id(true);
        respond(401, ['error' => 'Sign in to continue.']);
    }
    return $user;
}

function initializeLogin(PDO $db, array $user): array
{
    session_regenerate_id(true);
    $_SESSION = [
        'user_id' => (int)$user['id'],
        'username' => (string)$user['username'],
        'expires_at' => time() + 604800,
        'csrf' => bin2hex(random_bytes(32)),
    ];
    return [
        'authenticated' => true,
        'username' => (string)$user['username'],
        'csrf' => $_SESSION['csrf'],
        ...accountData($db, (int)$user['id']),
    ];
}

function verifyProofOfWork(string $nonce, mixed $counter): bool
{
    if (!is_string($counter) || !preg_match('/^\d{1,12}$/', $counter)) {
        return false;
    }
    $digest = hash('sha256', $nonce . ':' . $counter, true);
    return strlen($digest) === 32 && ord($digest[0]) === 0 && ord($digest[1]) === 0;
}

startSession();
$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

try {
    $db = database();
} catch (Throwable $error) {
    error_log('Friction Log database initialization failed: ' . $error->getMessage());
    respond(503, [
        'error' => 'Account storage is unavailable. Check that PHP SQLite support is enabled and the private data directory is writable.',
        'authenticated' => isset($_SESSION['user_id']),
        'csrf' => $_SESSION['csrf'],
    ]);
}

if ($action === 'session' && $method === 'GET') {
    if (!isset($_SESSION['user_id'])) {
        respond(200, ['authenticated' => false, 'csrf' => $_SESSION['csrf']]);
    }
    try {
        $user = authenticatedUser($db);
        respond(200, [
            'authenticated' => true,
            'username' => $user['username'],
            'csrf' => $_SESSION['csrf'],
            ...accountData($db, (int)$user['id']),
        ]);
    } catch (Throwable $error) {
        error_log('Friction Log session lookup failed: ' . $error->getMessage());
        respond(503, ['error' => 'Could not load account data.', 'authenticated' => true]);
    }
}

if ($action === 'challenge' && $method === 'GET') {
    checkRate($db, 'challenge', 30, 3600);
    $_SESSION['signup_nonce'] = bin2hex(random_bytes(32));
    $_SESSION['signup_started'] = time();
    respond(200, ['nonce' => $_SESSION['signup_nonce'], 'expiresIn' => 600, 'bits' => 16]);
}

if ($method !== 'POST') {
    header('Allow: GET, POST');
    respond(405, ['error' => 'Method not allowed.']);
}
requireSameOrigin();
requireCsrf();
$input = requestJson();

if ($action === 'register') {
    checkRate($db, 'register', 3, 3600);
    if (!secureRequest()) {
        respond(400, ['error' => 'Sign-up requires HTTPS. Enable an SSL certificate for this site first.']);
    }
    if (!empty($input['website'])) {
        respond(400, ['error' => 'Sign-up could not be completed.']);
    }
    $username = $input['username'] ?? null;
    $password = $input['password'] ?? null;
    $counter = $input['work'] ?? null;
    $nonce = $_SESSION['signup_nonce'] ?? null;
    $started = (int)($_SESSION['signup_started'] ?? 0);
    unset($_SESSION['signup_nonce'], $_SESSION['signup_started']);
    if (!is_string($username) || !preg_match('/^[A-Za-z0-9_-]{3,32}$/', $username) ||
        !is_string($password) || strlen($password) < 12 || strlen($password) > 128) {
        respond(422, ['error' => 'Use a 3–32 character username and a password of at least 12 characters.']);
    }
    if (!is_string($nonce) || $started < time() - 600 || time() - $started < 1 ||
        !verifyProofOfWork($nonce, $counter)) {
        respond(400, ['error' => 'The anti-bot check expired or was incomplete. Please try again.']);
    }
    $usernameKey = strtolower($username);
    try {
        $stmt = $db->prepare('INSERT INTO users (username, username_key, password_hash, created_at) VALUES (?, ?, ?, ?)');
        $stmt->execute([$username, $usernameKey, password_hash($password, PASSWORD_DEFAULT), time()]);
        $user = ['id' => (int)$db->lastInsertId(), 'username' => $username];
        respond(201, initializeLogin($db, $user));
    } catch (PDOException $error) {
        if (str_contains(strtolower($error->getMessage()), 'unique')) {
            respond(409, ['error' => 'That username is unavailable.']);
        }
        throw $error;
    }
}

if ($action === 'login') {
    checkRate($db, 'login', 10, 900);
    if (!secureRequest()) {
        respond(400, ['error' => 'Sign-in requires HTTPS. Enable an SSL certificate for this site first.']);
    }
    $username = $input['username'] ?? null;
    $password = $input['password'] ?? null;
    if (!is_string($username) || strlen($username) > 32 ||
        !is_string($password) || strlen($password) > 128) {
        respond(401, ['error' => 'Username or password is incorrect.']);
    }
    $stmt = $db->prepare('SELECT id, username, password_hash FROM users WHERE username_key = ?');
    $stmt->execute([strtolower($username)]);
    $user = $stmt->fetch();
    $dummyHash = (string)$db->query("SELECT meta_value FROM app_meta WHERE meta_key = 'dummy_password_hash'")->fetchColumn();
    $passwordMatches = password_verify($password, $user ? (string)$user['password_hash'] : $dummyHash);
    if (!$user || !$passwordMatches) {
        respond(401, ['error' => 'Username or password is incorrect.']);
    }
    if (password_needs_rehash((string)$user['password_hash'], PASSWORD_DEFAULT)) {
        $rehash = $db->prepare('UPDATE users SET password_hash = ? WHERE id = ?');
        $rehash->execute([password_hash($password, PASSWORD_DEFAULT), (int)$user['id']]);
    }
    respond(200, initializeLogin($db, $user));
}

if ($action === 'save') {
    $user = authenticatedUser($db);
    $data = validateData($input['data'] ?? null);
    $expectedRevision = $input['revision'] ?? null;
    if (!is_int($expectedRevision) || $expectedRevision < 0) {
        respond(422, ['error' => 'A valid account data revision is required.']);
    }
    $json = json_encode($data, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    if (!is_string($json)) {
        respond(422, ['error' => 'Activity data could not be encoded.']);
    }
    $db->exec('BEGIN IMMEDIATE');
    $check = $db->prepare('SELECT revision FROM user_data WHERE user_id = ?');
    $check->execute([(int)$user['id']]);
    $storedRevision = $check->fetchColumn();
    $actualRevision = $storedRevision === false ? 0 : (int)$storedRevision;
    if ($expectedRevision !== $actualRevision) {
        $db->rollBack();
        respond(409, [
            'error' => 'This account changed in another tab or device. Reload before saving again to avoid overwriting newer data.',
            'revision' => $actualRevision,
        ]);
    }
    if ($actualRevision === 0) {
        $stmt = $db->prepare('INSERT INTO user_data (user_id, data_json, updated_at, revision) VALUES (?, ?, ?, 1)');
        $stmt->execute([(int)$user['id'], $json, time()]);
        $newRevision = 1;
    } else {
        $stmt = $db->prepare('UPDATE user_data SET data_json = ?, updated_at = ?, revision = revision + 1 WHERE user_id = ? AND revision = ?');
        $stmt->execute([$json, time(), (int)$user['id'], $expectedRevision]);
        if ($stmt->rowCount() !== 1) {
            $db->rollBack();
            respond(409, [
                'error' => 'This account changed in another tab or device. Reload before saving again to avoid overwriting newer data.',
                'revision' => $actualRevision,
            ]);
        }
        $newRevision = $actualRevision + 1;
    }
    $db->commit();
    respond(200, ['saved' => true, 'revision' => $newRevision]);
}

if ($action === 'logout') {
    authenticatedUser($db);
    $_SESSION = [];
    session_regenerate_id(true);
    $_SESSION['csrf'] = bin2hex(random_bytes(32));
    respond(200, ['authenticated' => false, 'csrf' => $_SESSION['csrf']]);
}

respond(404, ['error' => 'Unknown request.']);
