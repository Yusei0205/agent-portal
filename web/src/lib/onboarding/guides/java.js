export default {
  java: {
    useCases: [
      ['Core banking and payment services', 'Strong typing, mature libraries and the JVM\'s performance make Java the default in many enterprises.'],
      ['High-throughput APIs', 'Virtual threads handle many concurrent blocking requests with simple code.'],
      ['Batch jobs and integrations', 'Scheduled jobs that move and transform data between systems.'],
    ],
    guide: [
      { title: 'Install a JDK', text: 'Use SDKMAN! (macOS, Linux, WSL) or download Eclipse Temurin. Check both the runtime and the compiler.', code: 'sdk list java              # pick a Temurin 25 build, e.g. 25.0.1-tem\nsdk install java 25.0.1-tem\njava -version\njavac -version' },
      { title: 'Create a Maven project', code: 'mvn archetype:generate -DgroupId=com.example -DartifactId=bank \\\n  -DarchetypeArtifactId=maven-archetype-quickstart -DinteractiveMode=false\ncd bank' },
      { title: 'Write modern Java', code: 'package com.example;\n\nimport java.math.BigDecimal;\n\npublic record Account(String id, BigDecimal balance) {\n  public Account {\n    if (balance.signum() < 0) throw new IllegalArgumentException("balance must be >= 0");\n  }\n  public Account withdraw(BigDecimal amount) {\n    if (amount.compareTo(balance) > 0) throw new IllegalStateException("insufficient funds");\n    return new Account(id, balance.subtract(amount));\n  }\n}' },
      { title: 'Test with JUnit and AssertJ', text: 'Add `junit-jupiter` and `assertj-core` as test dependencies in `pom.xml`.', code: 'class AccountTest {\n  @Test\n  void withdrawReducesBalance() {\n    var a = new Account("1", new BigDecimal("100.00"));\n    assertThat(a.withdraw(new BigDecimal("30.00")).balance()).isEqualByComparingTo("70.00");\n  }\n\n  @Test\n  void cannotOverdraw() {\n    var a = new Account("1", new BigDecimal("10.00"));\n    assertThatThrownBy(() -> a.withdraw(new BigDecimal("11.00"))).isInstanceOf(IllegalStateException.class);\n  }\n}' },
      { title: 'Build and test', code: 'mvn -q test\nmvn package           # target/bank-1.0-SNAPSHOT.jar\nmvn wrapper:wrapper   # then use ./mvnw so everyone uses the same Maven' },
    ],
    commands: [
      ['./mvnw clean verify', 'Compile, test and run all checks (what CI runs).'],
      ['./mvnw test -Dtest=AccountTest#cannotOverdraw', 'Run one test.'],
      ['./mvnw dependency:tree', 'See where a dependency comes from.'],
      ['./gradlew build / ./gradlew test --tests "*Account*"', 'The Gradle equivalents.'],
      ['jshell', 'Try Java snippets interactively.'],
    ],
    libraries: [
      ['[Maven Central](https://central.sonatype.com/)', 'Find artifacts, versions and the `<dependency>` snippet.'],
      ['[Java SE API docs](https://docs.oracle.com/en/java/javase/25/docs/api/)', 'The standard library reference.'],
      ['[dev.java](https://dev.java/learn/)', 'Official tutorials for modern Java.'],
      ['[JUnit user guide](https://docs.junit.org/current/user-guide/)', 'Assertions, parameterized tests, lifecycle.'],
    ],
    verify: [
      '`./mvnw clean verify` passes from a clean checkout.',
      'JaCoCo report (`target/site/jacoco/index.html`) covers the new branches.',
      'No compiler warnings in the changed classes.',
    ],
    rootCause: [
      'Debug the failing test in IntelliJ (right-click > Debug), add a breakpoint, and use Evaluate Expression to test a hypothesis without restarting.',
      'For `NoSuchMethodError` or `ClassNotFoundException`, check `dependency:tree` for two versions of the same library.',
    ],
    explain: [
      'What is the difference between the JDK and the JVM?',
      'Why compare `BigDecimal` with `compareTo` instead of `equals`?',
      'What does a record give you for free?',
    ],
    workshop: {
      title: 'Bank account kata',
      duration: '90 min',
      goal: 'Practise test-first Java with records, exceptions and BigDecimal.',
      prerequisites: ['JDK 21 or later', 'IntelliJ IDEA Community'],
      steps: [
        { title: 'Scaffold', text: 'Create the Maven project and add JUnit 5 and AssertJ.' },
        { title: 'Test first', text: 'For each rule write the failing test, then the code: deposit, withdraw, no overdraft, transfer between accounts, statement of transactions.' },
        { title: 'Parameterized test', code: '@ParameterizedTest\n@CsvSource({"100.00, 30.00, 70.00", "0.30, 0.10, 0.20"})\nvoid withdraws(String start, String amount, String expected) {\n  var a = new Account("1", new BigDecimal(start));\n  assertThat(a.withdraw(new BigDecimal(amount)).balance()).isEqualByComparingTo(expected);\n}' },
        { title: 'Break it with double', text: 'Switch to `double` and watch `0.30 - 0.10` fail. Explain why to your mentor.' },
      ],
      checkpoints: ['All tests green with `./mvnw verify`', 'Every rule has a test written before the code'],
    },
  },

  'spring-boot': {
    useCases: [
      ['A customer API', 'Spring Web for REST, Spring Data JPA with PostgreSQL, Flyway migrations, Spring Security with OAuth2/JWT.'],
      ['An event consumer', 'Spring for Apache Kafka reads events and updates a database, with retries and a dead-letter topic.'],
      ['A service on Kubernetes', 'Actuator health groups for probes, Micrometer metrics for Prometheus, a buildpack image.'],
    ],
    guide: [
      { title: 'Generate the project', code: 'curl https://start.spring.io/starter.zip \\\n  -d type=maven-project -d javaVersion=21 \\\n  -d dependencies=web,validation,data-jpa,postgresql,flyway,actuator \\\n  -d groupId=com.example -d artifactId=customers -o customers.zip\nunzip customers.zip -d customers && cd customers' },
      { title: 'Entity, repository, controller', code: '@Entity\nclass Customer {\n  @Id @GeneratedValue Long id;\n  @NotBlank String name;\n  @Email String email;\n}\n\ninterface CustomerRepository extends JpaRepository<Customer, Long> {}\n\n@RestController\n@RequestMapping("/customers")\nclass CustomerController {\n  private final CustomerRepository repo;\n  CustomerController(CustomerRepository repo) { this.repo = repo; }\n\n  @PostMapping @ResponseStatus(HttpStatus.CREATED)\n  Customer create(@Valid @RequestBody Customer c) { return repo.save(c); }\n\n  @GetMapping("/{id}")\n  Customer get(@PathVariable Long id) {\n    return repo.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));\n  }\n}' },
      { title: 'Create the table with Flyway', code: '-- src/main/resources/db/migration/V1__create_customer.sql\nCREATE TABLE customer (\n  id BIGSERIAL PRIMARY KEY,\n  name TEXT NOT NULL,\n  email TEXT\n);' },
      { title: 'Configure', code: '# src/main/resources/application.yml\nspring:\n  datasource:\n    url: ${DATABASE_URL:jdbc:postgresql://localhost:5432/postgres}\n    username: postgres\n    password: ${DATABASE_PASSWORD:dev}\n  jpa.hibernate.ddl-auto: validate\nmanagement.endpoints.web.exposure.include: health,info' },
      { title: 'Test the web layer', code: '@WebMvcTest(CustomerController.class)\nclass CustomerControllerTest {\n  @Autowired MockMvc mvc;\n  @MockitoBean CustomerRepository repo;\n\n  @Test\n  void rejectsBlankName() throws Exception {\n    mvc.perform(post("/customers").contentType(APPLICATION_JSON).content("{\\"name\\":\\"\\"}"))\n       .andExpect(status().isBadRequest());\n  }\n}' },
      { title: 'Run and check health', code: './mvnw spring-boot:run\ncurl localhost:8080/actuator/health\n./mvnw spring-boot:build-image   # OCI image, no Dockerfile' },
    ],
    commands: [
      ['./mvnw spring-boot:run', 'Run the app.'],
      ['./mvnw verify', 'Build and all tests (CI).'],
      ['./mvnw spring-boot:build-image', 'Build a container image with buildpacks.'],
      ['curl localhost:8080/actuator/health', 'Health status.'],
      ['--debug (program argument)', 'Prints the auto-configuration report: why each bean was or was not created.'],
    ],
    libraries: [
      ['[Spring Boot reference](https://docs.spring.io/spring-boot/index.html)', 'Configuration properties, features, how-to guides.'],
      ['[Spring guides](https://spring.io/guides)', 'Short official tutorials (REST, JPA, security, testing).'],
      ['[Spring Initializr](https://start.spring.io/)', 'Starter dependencies and versions that work together.'],
      ['[Testcontainers for Java](https://java.testcontainers.org/)', 'Real databases in tests.'],
    ],
    verify: [
      'Slice tests (`@WebMvcTest`, `@DataJpaTest`) and one `@SpringBootTest` with Testcontainers pass.',
      '`/actuator/health` is UP, and only health and info are exposed.',
      'Flyway migrates an empty database; `ddl-auto: validate` confirms entities match the schema.',
    ],
    rootCause: [
      'Startup failure: read the "APPLICATION FAILED TO START" block; it states the problem and an action. Then run with `--debug` for the condition report.',
      '400 with no detail: enable `server.error.include-binding-errors=always` locally to see which field failed validation.',
    ],
    explain: [
      'What is dependency injection, and why constructor injection?',
      'What does auto-configuration do, and how do you override it?',
      'Why use Flyway migrations with `ddl-auto: validate` instead of `update`?',
    ],
    workshop: {
      title: 'Customer service with Spring Boot and PostgreSQL',
      duration: '3 hours',
      goal: 'A production-shaped service: REST, validation, database, migrations, tests and health.',
      prerequisites: ['Java essentials module', 'Docker'],
      steps: [
        { title: 'Database', code: 'docker run -d --name pg -e POSTGRES_PASSWORD=dev -p 5432:5432 postgres:17' },
        { title: 'Build the service', text: 'Follow the guide: entity, repository, controller, Flyway migration.' },
        { title: 'Errors', text: 'Add `@RestControllerAdvice` that returns Problem Details for validation and not-found errors.' },
        { title: 'Integration test', text: 'Add Testcontainers PostgreSQL and a `@SpringBootTest` that creates and reads a customer.' },
        { title: 'Break it', text: 'Add a field to the entity without a migration. Read the startup error and fix it with `V2__...sql`.' },
      ],
      checkpoints: ['`./mvnw verify` green', 'Health UP', 'You can explain the startup error you caused'],
      stretch: ['Secure it with Spring Security so only authenticated users can create customers, with tests for 401.'],
    },
  },
};
