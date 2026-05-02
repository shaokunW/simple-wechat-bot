# getupdates response examples

These examples are captured from `POST /ilink/bot/getupdates`.

## Text message

```json
{
  "msgs": [
    {
      "seq": 2,
      "message_id": 7456010747576873000,
      "from_user_id": "o9cq80-3dwhqBgawxlqab0uv46uE@im.wechat",
      "to_user_id": "1a32331f2d06@im.bot",
      "client_id": "mmassistant_bypmsg_inbox_ca2753fbde1c3b53ffc6c2c734f2f74bmmo9cq800ElZPttzO3x_F3d5gVuWPw@weclaw_2_1777651487",
      "create_time_ms": 1777651488140,
      "update_time_ms": 1777651488303,
      "delete_time_ms": 0,
      "session_id": "",
      "group_id": "",
      "message_type": 1,
      "message_state": 2,
      "item_list": [
        {
          "type": 1,
          "create_time_ms": 1777651488140,
          "update_time_ms": 1777651488140,
          "is_completed": true,
          "button_item_list": [],
          "text_item": {
            "text": "hello"
          }
        }
      ],
      "context_token": "AARzJWAFAAABAAAAAAA8fvINo1eqMiTNIM/0aSAAAAB+9905Q6UiugPBawU3n3cyzQX+LkN8ofRzsCZYN0mt7g6w1cIRmGbwDgcwD+LfwBhTCzHa6L7S6/Zooini6V5YXAk1DT4S"
    }
  ],
  "sync_buf": "CAIQt62kot4zGIqtpKLeMw==",
  "get_updates_buf": "ChAIAhC3raSi3jMYiq2kot4zEjoxYTMyMzMxZjJkMDZAaW0uYm90OjA2MDAwMDAyOThkNjVlMGEzNWVhZDQyNWRhN2JlNjE3NmM1NDNm"
}
```

## Empty response

```json
{
  "msgs": [],
  "sync_buf": "CAIQt62kot4zGIqtpKLeMw==",
  "get_updates_buf": "ChAIAhC3raSi3jMYiq2kot4zEjoxYTMyMzMxZjJkMDZAaW0uYm90OjA2MDAwMDAyOThkNjVlMGEzNWVhZDQyNWRhN2JlNjE3NmM1NDNm"
}
```
