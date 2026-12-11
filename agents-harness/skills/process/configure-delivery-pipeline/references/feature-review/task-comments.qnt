module taskComments {
  type TaskId = str
  type MemberId = str
  type CommentId = str

  /// length は前後の空白を除いた文字数
  type Body = { text: str, length: int }

  /// @aggregate-root
  type Comment =
    | Posted({ taskId: TaskId, authorId: MemberId, body: Body })
    | Deleted({ taskId: TaskId, authorId: MemberId })

  type RejectReason =
    | TaskNotFound
    | NotAMember
    | EmptyBody
    | BodyTooLong({ max: int, actual: int })
    | DuplicateComment
    | CommentNotFound
    | NotAuthor
    | AlreadyDeleted
  type Result = Ok | Rejected(RejectReason)

  pure val MAX_BODY_LENGTH = 2000
  pure val TASKS: Set[TaskId] = Set("t-1", "t-2", "t-3", "t-4")
  pure val MEMBERS: Set[MemberId] = Set("m-1", "m-2", "m-3")
  pure val COMMENT_IDS: Set[CommentId] = Set("c-1", "c-2", "c-3")
  pure val BODIES: Set[Body] = Set(
    { text: "", length: 0 },
    { text: "了解です", length: 4 },
    { text: "2001 文字の本文", length: 2001 },
  )

  /// @aggregate-state
  var comments: CommentId -> Comment
  /// @action-result
  var lastResult: Result

  pure def taskOf(comment: Comment): TaskId =
    match comment {
      | Posted(c) => c.taskId
      | Deleted(c) => c.taskId
    }

  action init = all {
    comments' = Map(),
    lastResult' = Ok,
  }

  action reject(r: RejectReason): bool = all {
    comments' = comments,
    lastResult' = Rejected(r),
  }

  action postComment(commentId: CommentId, taskId: TaskId, authorId: MemberId, body: Body): bool =
    if (not(TASKS.contains(taskId))) reject(TaskNotFound)
    else if (not(MEMBERS.contains(authorId))) reject(NotAMember)
    else if (body.length == 0) reject(EmptyBody)
    else if (body.length > MAX_BODY_LENGTH) reject(BodyTooLong({ max: MAX_BODY_LENGTH, actual: body.length }))
    else if (comments.keys().contains(commentId)) reject(DuplicateComment)
    else all {
      comments' = comments.put(commentId, Posted({ taskId: taskId, authorId: authorId, body: body })),
      lastResult' = Ok,
    }

  action deleteComment(commentId: CommentId, actorId: MemberId): bool =
    if (not(comments.keys().contains(commentId))) reject(CommentNotFound)
    else match comments.get(commentId) {
      | Posted(c) =>
        if (c.authorId != actorId) reject(NotAuthor)
        else all {
          comments' = comments.set(commentId, Deleted({ taskId: c.taskId, authorId: c.authorId })),
          lastResult' = Ok,
        }
      | Deleted(_) => reject(AlreadyDeleted)
    }

  action step = any {
    {
      nondet commentId = COMMENT_IDS.oneOf()
      nondet taskId = TASKS.union(Set("t-unknown")).oneOf()
      nondet authorId = MEMBERS.union(Set("m-unknown")).oneOf()
      nondet body = BODIES.oneOf()
      postComment(commentId, taskId, authorId, body)
    },
    {
      nondet commentId = COMMENT_IDS.oneOf()
      nondet actorId = MEMBERS.oneOf()
      deleteComment(commentId, actorId)
    },
  }

  val commentsBelongToKnownTasks =
    comments.keys().forall(id => TASKS.contains(taskOf(comments.get(id))))

  val postedBodiesAreWithinLimits =
    comments.keys().forall(id =>
      match comments.get(id) {
        | Posted(c) => c.body.length >= 1 and c.body.length <= MAX_BODY_LENGTH
        | Deleted(_) => true
      }
    )

  val invariants = commentsBelongToKnownTasks and postedBodiesAreWithinLimits
}
