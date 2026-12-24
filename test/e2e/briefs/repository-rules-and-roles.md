# Repository rules and project roles

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Part A: repository names and addresses

### Who and where

Anyone adding a repository: Project settings > Repositories > Add repositories (Browse connection, Add by URL, Create
repository), New project step 2, `POST /api/projects/:id/repos` and `/repos/bulk`.

### Expected

- A name of letters, numbers, dots, dashes and underscores (1 to 120) with an https, ssh or `git@host:owner/name`
  address is added.
- Other names (space, slash, `.`, `..`, `.git`, leading `-`) answer 400 and show exactly
  "Repository name can use only letters, numbers, dots, dashes and underscores."
- Other addresses (`http://`, `git://`, a folder, `file://`) answer 400 "Use an https or SSH address."
- A second repository with the same name, in any letter case: 409 "This project already has a repository with that name."
- Bulk add: each refused item is in `errors` with its message, the rest are added. The dialog says
  "N failed." followed by each address and its message. Without a name, the last part of the address is used.
- With `PORTAL_ALLOW_LOCAL_REPOS=1` (the e2e harness sets it) folders, `file://` and loopback `http://` also work.
  A portal started without it refuses them.
- Repositories already in a project keep syncing.

### Out of reach for E2E

A repository saved before this change with a name such as `../x`: Sync records "The repository name "../x" cannot be
used as a folder. Remove the repository and add it again with another name." on that repository.
