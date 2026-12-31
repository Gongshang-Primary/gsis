using Workerd = import "/workerd/workerd.capnp";

# No HTTP listeners or network bindings. Global fetch can read only an empty folder.
const config :Workerd.Config = (
  services = [
    (name = "benchmark", worker = (
      modules = [(name = "worker.js", esModule = embed "worker.js")],
      compatibilityDate = "2026-06-01",
      globalOutbound = "offline",
      durableObjectNamespaces = [
        (className = "BenchmarkSchool", uniqueKey = "roster-benchmark", enableSql = true)
      ],
      durableObjectStorage = (localDisk = "storage"),
      bindings = [
        (name = "SCHOOL", durableObjectNamespace = (className = "BenchmarkSchool")),
        (name = "ADMIN_EMAILS", text = "benchadmin1@gsps.edu.sg,benchadmin2@gsps.edu.sg")
      ]
    )),
    (name = "storage", disk = (path = "sqlite", writable = true)),
    (name = "offline", disk = (path = "offline", writable = false))
  ]
);
