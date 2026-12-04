# 🔍 Code Review Report

## Summary

| Metric | Value |
|--------|-------|
| **Overall Score** | 11/100 |
| **Files Reviewed** | 1 |
| **Critical Issues** | 3 |
| **High Priority Tests** | 7 |
| **Refactoring Opportunities** | 5 |

## 🎯 Top Recommendations

1. 🚨 **Security**: Block merge until the three new functions are fixed. searchTodos, searchTodosByStatus and getTodosByUser build SQL by string interpolation or concatenation, which allows SQL injection. Rewrite them with parameterized queries (`$1` placeholders), putting the LIKE wildcards in the bound value. Change `completed` from `string` to `boolean`, converting and validating it at the request boundary.
   - Files: src/todo.ts

2. 🚨 **Testing**: Add db-mocked tests for searchTodos, searchTodosByStatus and getTodosByUser. They should assert that malicious input is never placed in the SQL text and is passed as a bound parameter instead. These tests fail on the current code and will guard the fix.
   - Files: src/todo.test.ts, src/todo.ts

3. ⚠️ **Security**: getTodosByUser trusts a caller-supplied userId, which is a broken access control risk (OWASP A01). Take the user ID from the authenticated session, and add ownership checks to getTodoById, updateTodoStatus and deleteTodo.
   - Files: src/todo.ts

4. ⚠️ **Testing**: Raise coverage from about 22%. Only validateTodoInput and sanitizeInput are tested, and createTodo is imported but never called. Add tests for createTodo, getTodoById (null and found), updateTodoStatus (parameter order) and deleteTodo. Also cover the whitespace-only, boundary-length and missing-description cases of validateTodoInput.
   - Files: src/todo.test.ts, src/todo.ts

5. 📝 **Bug Risk**: Replace the unchecked `rows as Todo[]` casts with typed query results and explicit row mapping. SQL `created_at` likely does not match the `createdAt` field. Also fix the validate-then-escape ordering in createTodo, where escaping can push a title past the 200-character limit, and prefer escaping at render time.
   - Files: src/todo.ts

## 📁 File Details

### 📄 `src/todo.ts`

**Quality Score:** 3/100 | **Coverage:** ~22%

#### Issues (8)
  - Line 121: `critical` SQL injection in searchTodos (OWASP A03). The user-supplied `keyword` is interpolated straight into the SQL string, in two places. An input such as `%' OR '1'='1` returns every row. An input such as `'; DROP TABLE todos; --` can modify or destroy data, depending on whether the driver allows stacked queries. UNION-based payloads can also read other tables. The rest of the file uses parameterized queries, so this is inconsistent with it.
  - Line 132: `critical` SQL injection in searchTodosByStatus (OWASP A03). The `completed` parameter is typed `string` and concatenated unquoted into the WHERE clause. No quoting escape is needed to exploit it. A value like `true OR 1=1` or `false; DELETE FROM todos` is injected directly. The `string` type for a boolean column also invites this misuse.
  - Line 143: `critical` SQL injection in getTodosByUser (OWASP A03). The `userId` is interpolated inside single quotes, so a value like `x' OR '1'='1` returns every user's todos. This is also a broken access control risk (A01): the function trusts a caller-supplied user ID and does no authorization check, so any caller can read any user's todos.

  *...and 5 more*

#### Test Gaps (12)
  - `searchTodos() lines 115-123 (new in this PR)` (critical priority)
  - `searchTodosByStatus() lines 125-133 (new in this PR)` (critical priority)

  *...and 10 more*

#### Refactoring Opportunities (5)
  - **extract-function**: Four functions repeat the same two steps: run a query, then cast the rows with `rows as Todo[]`. Extract a private `queryTodos` helper so the row-to-Todo mapping lives in one place. The helper forwards its arguments unchanged with `Parameters<typeof db.query>`, so `db.query` receives exactly the same arguments as before. The SQL text and its construction stay as they were. This refactor only removes the duplication.
  - **simplify**: The explicit empty-array check followed by `rows[0]` can be one expression using nullish coalescing. A missing first row is `undefined`, which `??` turns into `null`.

  *...and 3 more*

---

*Generated at 2026-12-04T13:41:20.377Z • Duration: 122046ms*
