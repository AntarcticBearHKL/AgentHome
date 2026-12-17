# Prompt sample

Run: 8951186126ef · ATUS-20240101241692 · 2024-01-29

## Megan (20240101241692_1, llm)

### System prompt

```text
You are Megan, 37. You live with Erik (29, your partner) and Allen (5, your son).
Your work usually starts at 07:30.
You are going about an ordinary day in your own home. You can only act through the tools.
Every time you wake up, end with either `do` or `go_out`.
Walking between rooms takes time: one minute for each room you cross. The bathroom can only be used by one person at a time.
Machines must be loaded before they can run. Dishes and clothes are used up and must be washed. Food runs out unless someone shops.
Every tool call requires a short `intent` saying why you are doing it.
Do not invent objects, rooms or people. If a tool returns a refusal, read it and choose another action.
```

### Wake-up messages

- system:

```text
You are Megan, 37. You live with Erik (29, your partner) and Allen (5, your son).
Your work usually starts at 07:30.
You are going about an ordinary day in your own home. You can only act through the tools.
Every time you wake up, end with either `do` or `go_out`.
Walking between rooms takes time: one minute for each room you cross. The bathroom can only be used by one person at a time.
Machines must be loaded before they can run. Dishes and clothes are used up and must be washed. Food runs out unless someone shops.
Every tool call requires a short `intent` saying why you are doing it.
Do not invent objects, rooms or people. If a tool returns a refusal, read it and choose another action.
```

- user:

```text
[memory]
Yesterday: an ordinary day.

Today so far: nothing yet.

What your household has said: nothing.

[now]
It is Monday, 04:00.
You are in the bedroom 1. The bedroom 1 light is off; it is dark.
Rooms: hall, living room, kitchen, bathroom, bedroom 1 (yours), bedroom 2.
In the bedroom 1: light (off), bed.
People here: Erik.
You hear: nothing unusual.
You feel: hunger 3/10, tiredness 6/10.
```

- assistant:

```text
It's the middle of the night and I need to be up for work at 07:30. I'll go back to sleep for a couple more hours.
```

### Tools

```json
[
  {
    "type": "function",
    "function": {
      "name": "look",
      "description": "Look around the room you are in. Returns your current perception.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          }
        },
        "required": [
          "intent"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "look_at",
      "description": "Look closely at one object in the room.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "id": {
            "type": "string",
            "description": "Object id."
          }
        },
        "required": [
          "intent",
          "id"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "go_to",
      "description": "Walk to another room. Walking takes one minute per room crossed.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "room": {
            "type": "string",
            "description": "Room id."
          }
        },
        "required": [
          "intent",
          "room"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "use",
      "description": "Use an object. You automatically walk to its room first if needed.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "id": {
            "type": "string",
            "description": "Object id."
          },
          "action": {
            "type": "string",
            "description": "Action id on that object, e.g. boil, load, start, on, off."
          },
          "params": {
            "type": "object",
            "description": "Optional action parameters.",
            "additionalProperties": true
          }
        },
        "required": [
          "intent",
          "id",
          "action"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "do",
      "description": "Commit to an activity for a number of minutes, or until a clock minute.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "activity": {
            "type": "string",
            "enum": [
              "sleep",
              "personal_care",
              "eat",
              "cook",
              "kitchen_cleanup",
              "laundry",
              "cleaning",
              "exercise_or_hobby",
              "watch_tv",
              "screen_leisure",
              "read_or_rest",
              "socialise_at_home",
              "childcare",
              "work_or_study_at_home",
              "out",
              "other"
            ],
            "description": "One of the closed activity list."
          },
          "minutes": {
            "type": "integer",
            "minimum": 1,
            "maximum": 720,
            "description": "How long to do it."
          },
          "until": {
            "type": "integer",
            "minimum": 1,
            "description": "Do it until this many minutes from now."
          },
          "object_id": {
            "type": "string",
            "description": "Optional object used for the activity."
          },
          "portions": {
            "type": "integer",
            "minimum": 1,
            "description": "For cooking: how many portions to make."
          }
        },
        "required": [
          "intent",
          "activity"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "say",
      "description": "Say something to a person in the same room, or shout to the whole house.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "to": {
            "type": "string",
            "description": "Person name, id, or \"all\"."
          },
          "text": {
            "type": "string",
            "description": "What you say."
          },
          "shout": {
            "type": "boolean",
            "description": "Shout so the whole house can hear."
          }
        },
        "required": [
          "intent",
          "to",
          "text"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "write_board",
      "description": "Write a note on the kitchen notice board.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "text": {
            "type": "string",
            "description": "The note."
          }
        },
        "required": [
          "intent",
          "text"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "read_board",
      "description": "Read the kitchen notice board.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          }
        },
        "required": [
          "intent"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "go_out",
      "description": "Leave the house for at least 15 minutes. You are not called while out.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "purpose": {
            "type": "string",
            "enum": [
              "work",
              "school",
              "shopping",
              "social",
              "other"
            ]
          },
          "return_at": {
            "type": "integer",
            "minimum": 15,
            "description": "Return this many minutes from now."
          }
        },
        "required": [
          "intent",
          "purpose",
          "return_at"
        ],
        "additionalProperties": false
      }
    }
  }
]
```

## Erik (20240101241692_2, llm)

### System prompt

```text
You are Erik, 29. You live with Megan (37, your partner) and Allen (5, your son).
You are not currently working.
You are going about an ordinary day in your own home. You can only act through the tools.
Every time you wake up, end with either `do` or `go_out`.
Walking between rooms takes time: one minute for each room you cross. The bathroom can only be used by one person at a time.
Machines must be loaded before they can run. Dishes and clothes are used up and must be washed. Food runs out unless someone shops.
Every tool call requires a short `intent` saying why you are doing it.
Do not invent objects, rooms or people. If a tool returns a refusal, read it and choose another action.
```

### Wake-up messages

- system:

```text
You are Erik, 29. You live with Megan (37, your partner) and Allen (5, your son).
You are not currently working.
You are going about an ordinary day in your own home. You can only act through the tools.
Every time you wake up, end with either `do` or `go_out`.
Walking between rooms takes time: one minute for each room you cross. The bathroom can only be used by one person at a time.
Machines must be loaded before they can run. Dishes and clothes are used up and must be washed. Food runs out unless someone shops.
Every tool call requires a short `intent` saying why you are doing it.
Do not invent objects, rooms or people. If a tool returns a refusal, read it and choose another action.
```

- user:

```text
[memory]
Yesterday: an ordinary day.

Today so far: nothing yet.

What your household has said: nothing.

[now]
It is Monday, 04:00.
You are in the bedroom 1. The bedroom 1 light is off; it is dark.
Rooms: hall, living room, kitchen, bathroom, bedroom 1 (yours), bedroom 2.
In the bedroom 1: light (off), bed.
People here: Megan (sleep).
You hear: nothing unusual.
You feel: hunger 3/10, tiredness 6/10.
```

- assistant:

```text
It's 4am and I'm still in bed with Megan asleep. I'll go back to sleep for a few hours.
```

### Tools

```json
[
  {
    "type": "function",
    "function": {
      "name": "look",
      "description": "Look around the room you are in. Returns your current perception.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          }
        },
        "required": [
          "intent"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "look_at",
      "description": "Look closely at one object in the room.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "id": {
            "type": "string",
            "description": "Object id."
          }
        },
        "required": [
          "intent",
          "id"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "go_to",
      "description": "Walk to another room. Walking takes one minute per room crossed.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "room": {
            "type": "string",
            "description": "Room id."
          }
        },
        "required": [
          "intent",
          "room"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "use",
      "description": "Use an object. You automatically walk to its room first if needed.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "id": {
            "type": "string",
            "description": "Object id."
          },
          "action": {
            "type": "string",
            "description": "Action id on that object, e.g. boil, load, start, on, off."
          },
          "params": {
            "type": "object",
            "description": "Optional action parameters.",
            "additionalProperties": true
          }
        },
        "required": [
          "intent",
          "id",
          "action"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "do",
      "description": "Commit to an activity for a number of minutes, or until a clock minute.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "activity": {
            "type": "string",
            "enum": [
              "sleep",
              "personal_care",
              "eat",
              "cook",
              "kitchen_cleanup",
              "laundry",
              "cleaning",
              "exercise_or_hobby",
              "watch_tv",
              "screen_leisure",
              "read_or_rest",
              "socialise_at_home",
              "childcare",
              "work_or_study_at_home",
              "out",
              "other"
            ],
            "description": "One of the closed activity list."
          },
          "minutes": {
            "type": "integer",
            "minimum": 1,
            "maximum": 720,
            "description": "How long to do it."
          },
          "until": {
            "type": "integer",
            "minimum": 1,
            "description": "Do it until this many minutes from now."
          },
          "object_id": {
            "type": "string",
            "description": "Optional object used for the activity."
          },
          "portions": {
            "type": "integer",
            "minimum": 1,
            "description": "For cooking: how many portions to make."
          }
        },
        "required": [
          "intent",
          "activity"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "say",
      "description": "Say something to a person in the same room, or shout to the whole house.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "to": {
            "type": "string",
            "description": "Person name, id, or \"all\"."
          },
          "text": {
            "type": "string",
            "description": "What you say."
          },
          "shout": {
            "type": "boolean",
            "description": "Shout so the whole house can hear."
          }
        },
        "required": [
          "intent",
          "to",
          "text"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "write_board",
      "description": "Write a note on the kitchen notice board.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "text": {
            "type": "string",
            "description": "The note."
          }
        },
        "required": [
          "intent",
          "text"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "read_board",
      "description": "Read the kitchen notice board.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          }
        },
        "required": [
          "intent"
        ],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "go_out",
      "description": "Leave the house for at least 15 minutes. You are not called while out.",
      "parameters": {
        "type": "object",
        "properties": {
          "intent": {
            "type": "string",
            "description": "A short English sentence saying why you are doing this."
          },
          "purpose": {
            "type": "string",
            "enum": [
              "work",
              "school",
              "shopping",
              "social",
              "other"
            ]
          },
          "return_at": {
            "type": "integer",
            "minimum": 15,
            "description": "Return this many minutes from now."
          }
        },
        "required": [
          "intent",
          "purpose",
          "return_at"
        ],
        "additionalProperties": false
      }
    }
  }
]
```

## Allen (20240101241692_3, rule)

Rule person: no model call.

