export default {
  id: 'java',
  label: 'Java',
  icon: 'code-2',
  summary: 'Building Java services: the JDK and build tools, modern Java, testing, and Spring Boot.',
  modules: [
    {
      id: "java",
      title: "Java essentials",
      tags: ["Java 25 LTS", "Maven", "Gradle", "JUnit"],
      summary: "Modern Java is concise: records, sealed types, pattern matching and virtual threads.",
      sections: [
        {
          heading: "Toolchain",
          items: [
            "Use a current **LTS** JDK (Java 25 is the latest LTS; 21 and 17 are still widely used). Get it from a vendor build such as Eclipse Temurin or Amazon Corretto, and manage versions with SDKMAN!.",
            "Build with **Maven** or **Gradle**, and always through the wrapper committed to the repo (`./mvnw`, `./gradlew`) so everyone uses the same version.",
          ],
        },
        {
          heading: "Modern language features",
          rows: [
            [
              "Records",
              "Immutable data carriers: `record Money(BigDecimal amount, String currency) {}`.",
            ],
            [
              "Sealed types + pattern matching",
              "`switch` over a sealed interface is checked for completeness by the compiler.",
            ],
            [
              "Virtual threads",
              "Cheap threads (Java 21+) let blocking, thread-per-request code scale without reactive frameworks.",
            ],
            [
              "`var`, text blocks, `Optional`",
              "Less boilerplate; return `Optional` instead of `null` from lookups.",
            ],
          ],
        },
        {
          heading: "Testing",
          items: [
            "**JUnit** for tests, **AssertJ** for readable assertions, **Mockito** for mocks.",
            "**Testcontainers** starts a real PostgreSQL, Kafka or Redis in Docker for integration tests.",
            "**JaCoCo** measures coverage and feeds SonarQube.",
          ],
        },
      ],
      links: [
        {
          label: "Learn Java (dev.java)",
          url: "https://dev.java/learn/",
        },
        {
          label: "Maven guides",
          url: "https://maven.apache.org/guides/",
        },
        {
          label: "Gradle user guide",
          url: "https://docs.gradle.org/current/userguide/userguide.html",
        },
        {
          label: "JUnit",
          url: "https://junit.org/",
        },
        {
          label: "Testcontainers",
          url: "https://testcontainers.com/",
        },
        {
          label: "JaCoCo",
          url: "https://www.eclemma.org/jacoco/",
        },
      ],
      notes: [
        "`==` compares object references; compare strings and boxed numbers with `.equals()`.",
        "Use `BigDecimal` (built from a String) for money; `double` cannot represent 0.1 exactly.",
        "Set `JAVA_HOME` and the toolchain version in the build so the IDE, CLI and CI use the same JDK.",
      ],
      troubleshooting: [
        [
          "`UnsupportedClassVersionError`",
          "Compiled with a newer JDK than the one running it. Align the `release`/toolchain version with the runtime image.",
        ],
        [
          "`NullPointerException` deep in a call chain",
          "Read the helpful NPE message (it names the null expression); validate inputs at the boundary and return `Optional` from lookups.",
        ],
        [
          "Dependency conflict (`NoSuchMethodError`)",
          "Two versions of a library on the classpath. Inspect with `./mvnw dependency:tree` or `./gradlew dependencies` and manage versions with a BOM.",
        ],
      ],
      video: {
        id: "l9AzO1FMgM8",
        title: "Java in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "flow",
        caption: "From source to running JVM",
        steps: [
          {
            label: ".java",
            note: "source",
          },
          {
            label: "javac",
            note: "Maven / Gradle build",
          },
          {
            label: ".class / .jar",
            note: "bytecode",
          },
          {
            label: "JVM",
            note: "JIT compiles hot code",
            tone: "ok",
          },
        ],
      },
    },
    {
      id: "spring-boot",
      title: "Spring Boot",
      tags: ["Spring Boot 4", "Spring Framework 7", "Actuator"],
      summary: "The standard way to build Java services: auto-configuration, embedded server, production features built in.",
      sections: [
        {
          heading: "Essentials",
          items: [
            "Generate a project at **start.spring.io** with Web, Validation, Data JPA, Actuator and Security.",
            "Spring Boot 4 (on Spring Framework 7) needs Java 17 or later and is built for Java 25; it moves to Jakarta EE 11 and JSpecify null-safety annotations. Read the release notes before upgrading from 3.x.",
            "Use **constructor injection** (no field `@Autowired`), keep controllers thin, and put logic in services.",
            "Validate request bodies with `@Valid` and Jakarta Bean Validation annotations, and map errors with `@RestControllerAdvice` (Problem Details, RFC 9457).",
          ],
        },
        {
          heading: "Production features",
          rows: [
            [
              "Actuator",
              "`/actuator/health` (with liveness and readiness groups for Kubernetes), metrics and info. Expose only what you need.",
            ],
            [
              "Configuration",
              "`application.yml` plus profiles; override with environment variables in each environment.",
            ],
            [
              "Testing",
              "`@SpringBootTest` for the full app, slices like `@WebMvcTest` and `@DataJpaTest` for speed, Testcontainers for the database.",
            ],
            [
              "Container images",
              "`./mvnw spring-boot:build-image` builds an OCI image with Cloud Native Buildpacks, no Dockerfile needed.",
            ],
          ],
        },
      ],
      code: {
        label: "A REST controller",
        text: `@RestController
  @RequestMapping("/items")
  class ItemController {
    private final ItemService items;
    ItemController(ItemService items) { this.items = items; }
  
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    Item create(@Valid @RequestBody Item item) {
      return items.save(item);
    }
  }`,
      },
      links: [
        {
          label: "Spring Boot docs",
          url: "https://docs.spring.io/spring-boot/index.html",
        },
        {
          label: "Spring Initializr",
          url: "https://start.spring.io/",
        },
        {
          label: "Spring Boot 4.0 release notes",
          url: "https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Release-Notes",
        },
        {
          label: "Spring guides",
          url: "https://spring.io/guides",
        },
      ],
      notes: [
        "Spring Boot 4 moved to Jakarta EE 11 and modular starters; libraries still on `javax.*` will not work.",
        "Expose only the Actuator endpoints you need (`management.endpoints.web.exposure.include=health,info`). `env` and `heapdump` can leak secrets.",
        "`@Transactional` only works on public methods called through the Spring proxy, not on calls within the same class.",
      ],
      troubleshooting: [
        [
          "\"Port 8080 was already in use\"",
          "Another app is running. Stop it or set `server.port`.",
        ],
        [
          "\"Failed to configure a DataSource\"",
          "A JPA starter is on the classpath but no database is configured. Add the `spring.datasource.*` settings or a Testcontainers/H2 setup for tests.",
        ],
        [
          "Bean creation fails with a circular dependency",
          "Two services depend on each other. Extract the shared logic into a third bean; do not just allow circular references.",
        ],
        [
          "Every request returns 401 after adding Security",
          "Spring Security locks everything by default. Define a `SecurityFilterChain` bean that permits your public paths.",
        ],
      ],
      visual: {
        kind: "layers",
        caption: "Layers of a Spring Boot service",
        layers: [
          {
            label: "Web",
            items: ["@RestController", "@Valid request bodies", "@RestControllerAdvice errors"],
          },
          {
            label: "Service",
            items: ["@Service business logic", "@Transactional"],
          },
          {
            label: "Data",
            items: ["Spring Data repositories", "Flyway migrations"],
          },
          {
            label: "Ops",
            items: ["Actuator health", "Micrometer metrics", "OpenTelemetry traces"],
          },
        ],
      },
    },
  ],
};
