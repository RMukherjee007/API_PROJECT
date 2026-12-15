# Yield advisory benchmark lab

The [measurement protocol](PROTOCOL.md) defines the workload and acceptance criteria. All benchmark harness files live beneath this directory. No benchmark sends traffic to a bank or external market-data service.

## Reproduce

Run the commands from the repository root. Use Node 24.13.0, npm, Python 3 with its standard library, MySQL Community 9.6 (both client and server), Redis 8.8 and macOS BSD ps/sysctl for exact resource telemetry. The database and cache must be available as executables on PATH. The stack creates private temporary databases and loopback listeners on ports 28410–28421. Allow local process creation and loopback networking. No existing database credentials are used. The checked-in npm lockfile and the separate tool lockfile pin the JavaScript packages.

```sh
npm ci
npm ci --prefix benchmarks/tooling
export NODE_ENV=test LOG_FILE=false
export HMAC_SHARED_SECRET=ci-hmac-secret-for-testing-only-32-chars
export JWT_SECRET=ci-jwt-secret-for-testing-only-32-chars
npm test -- --runInBand --silent --forceExit --coverage \
  '--collectCoverageFrom=src/**/*.js' '--collectCoverageFrom=!src/**/*.test.js' \
  --coverageReporters=json-summary --coverageReporters=text \
  --coverageDirectory=benchmarks/results/coverage --json \
  --outputFile=benchmarks/results/jest.json > benchmarks/results/coverage-run.txt 2>&1
npm run test:security > benchmarks/results/security-smoke.txt
python3 benchmarks/inventory.py
python3 benchmarks/oracle.py
node benchmarks/finance.cjs
python3 benchmarks/stack.py load
python3 benchmarks/stack.py checks
python3 benchmarks/stack.py default
```

Run the stack phases sequentially. Each initializes and disposes its own MySQL and Redis. Allow approximately 17 minutes for the load matrix and follow-up checks. The stack constructs a fresh production-mode environment and random test secrets for each stage. The shell's test-mode environment above applies only to the test/financial commands. Output is written to the gitignored `benchmarks/results/` directory; copy the directory first to preserve a previous run. The fixed 2030 value date must be in the future for the API validation workload. Running other CPU-intensive jobs, changing power modes or competing for memory can change the timings.
